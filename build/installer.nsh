; S Flow Studio — installer safety (0.1.6)
;
; 0.1.6 (user ki sakht shart: lock par rukna qabool nahi, install
; har haal mein ho jaye): purani folder Rename na ho sake to
; installer rukta NAHI — pehle install folder se chal rahe purane
; processes band kiye jate hain (sirf wahi PIDs, installer khud aur
; us ka parent kabhi nahi, taskkill /T kabhi nahi), phir bhi lock
; rahe to nayi alag folder (S Flow Studio-0.1.20, zaroorat par -2,
; -3...) mein install hota hai, shortcut/registry wahi point karte
; hain, purana uninstaller raaste se hata diya jata hai taake wo
; error dialog na de, aur purani folder nayi install pakki honay
; ke baad saaf karne ki koshish hoti hai (na saaf ho to wahin reh
; jati hai, accounts/login Roaming mein mehfooz).
;
; Naya masla (0.1.4, user screenshot): "Extract: error writing to file
; C:\Users\...\AppData\Local\Temp\nsiXXXX.tmp\WinShell.dll" — aur
; purani app PC se gayab ho chuki thi.
;
; Deep check:
; 1. WinShell.dll electron-builder ka plugin hai jo install section ke
;    AAKHIR mein shortcut banate waqt pehli dafa $PLUGINSDIR (Temp ke
;    nsiXXXX.tmp) mein extract hota hai — nayi files nikalne ke BAAD.
;    Extract fail honay ki aam wajahen: C: drive par jagah khatam
;    (nayi app ~503 MB + Temp mein ~176 MB package ek saath chahiye),
;    antivirus ka Temp mein .dll girne se rokna/quarantine, ya Temp
;    folder permission/lock. System/nsExec plugin pehle nikal chuke
;    thay, is liye Temp bilkul band nahi tha — ya jagah install ke
;    beech mein khatam hui, ya antivirus ne khaas WinShell.dll roka.
; 2. Asal design khami 0.1.3/0.1.4 ki thi: customCheckAppRunning
;    purani install folder ko nayi files nikalne se PEHLE hi
;    RMDir /r se delete kar deta tha. Us ke baad koi bhi fail
;    (extract, disk, antivirus) ho to user ke paas app hi nahi
;    rehti thi. Yahi user ke saath hua.
;
; 0.1.5 fix — purani app tab tak mehfooz jab tak nayi tayyar na ho:
; A. Preflight (customInit mein aur install section mein dobara,
;    kuch bhi chhoone se pehle): install drive + Temp drive ki khaali
;    jagah naapo (ek hi drive ho to 1000 MB, warna install 700 MB +
;    Temp 350 MB), Temp mein .dll test-file likh kar dekho (retry
;    ke saath), install folder mein test-file likho, aur WinShell
;    plugin ko pehle hi ek be-zarar call se extract karwa lo taake
;    extract wala fail purani app chhoone se pehle hi aa jaye.
;    Jagah/Temp masla ho to Roman Urdu wajah + Retry/Cancel; Cancel
;    par installer ruk jata hai, purani app bilkul mehfooz.
; B. Purani folder DELETE nahi hoti — processes ke intezar ke baad
;    usay saath wali ".sflow-old" backup folder mein Rename kar diya
;    jata hai (busy file par 60 second retry). Rename na ho sake to
;    Roman Urdu wajah de kar ruk jao, purani app wahin ki wahin.
;    Backup ke baad purana uninstaller registry wali jagah par nahi
;    milta, electron-builder khud aage badh jata hai (0.1.3 wala
;    raasta) — Abort wala purana uninstaller phir bhi raaste mein
;    nahi aata.
; C. customInstall: nayi exe maujood honay ki tasdeeq ke BAAD hi
;    backup delete hota hai. Nayi exe na ho to backup wapas purani
;    jagah Rename karke purani app bahaal kar di jati hai.
; D. .onInstFailed: install beech mein fail ho jaye (extract error
;    waghera) aur nayi exe na bani ho to partial nayi folder saaf
;    karke backup se purani app wahin wapas rakh di jati hai.
;    Agli dafa installer khulne par bhi customInit yehi bahaali
;    check karta hai (registry wali jagah exe na ho, backup ho).
;
; Hifazat: koi process kill nahi (taskkill bilkul nahi), sirf
; intezar. Delete sirf wahi folder jo ".sflow-old" backup ho ya
; "S Flow Studio" par khatam honay wali lambi path ho — accounts/
; userData (Roaming) kabhi nahi chhoota,
; deleteAppDataOnUninstall=false barqarar hai.

!include "LogicLib.nsh"

!ifndef BUILD_UNINSTALLER
Var /GLOBAL sflowBackupDir
Var /GLOBAL sflowOldDir
Var /GLOBAL sflowFallback
Var /GLOBAL sflowInstLocked
Var /GLOBAL sflowOldUninstallString
Var /GLOBAL sflowPrevDir
Var /GLOBAL sflowExplicitDir
Var /GLOBAL sflowSideBySide
!endif

; --- 0.1.16: har marhala log file mein. Purana helper koi log nahi
;     likhta tha, is liye nakami ki asal wajah PC se pakki nahi hoti
;     thi. Log: %TEMP%\sflow-update-installer.log
!macro sflowLog MSG
  ClearErrors
  FileOpen $9 "$TEMP\sflow-update-installer.log" a
  IfErrors +4
    FileSeek $9 0 END
    FileWrite $9 "${MSG}$\r$\n"
    FileClose $9
  ClearErrors
!macroend

; --- 0.1.18: installer khud bhi update result likhta hai (bina BOM,
;     seedha app ke updates folder mein). Purana (0.1.16) helper
;     PowerShell UTF8 BOM ke saath log likhta tha jo app parh hi
;     nahi sakti thi — 'record nahi mila' aata tha. Ab installer
;     chale to record pakka milega, chahe helper purana ho.
!macro sflowResultJson STAGE CODE
  ; 0.1.20 PAKKI KHAMI: Electron userData productName se banta hai
  ; (%APPDATA%\S Flow Studio), lekin yahan sirf s-flow-studio
  ; hardcode tha — installer result likhta tha, app parhti kahin
  ; aur thi, is liye 'record nahi mila' aata raha. Ab dono jagah.
  SetShellVarContext current
  CreateDirectory "$APPDATA\S Flow Studio\updates"
  ClearErrors
  FileOpen $9 "$APPDATA\S Flow Studio\updates\update-install-result.json" w
  IfErrors +3
    FileWrite $9 '{"stage":"${STAGE}","installerExitCode":${CODE},"relaunchedExe":null,"at":"installer"}'
    FileClose $9
  CreateDirectory "$APPDATA\s-flow-studio\updates"
  ClearErrors
  FileOpen $9 "$APPDATA\s-flow-studio\updates\update-install-result.json" w
  IfErrors +3
    FileWrite $9 '{"stage":"${STAGE}","installerExitCode":${CODE},"relaunchedExe":null,"at":"installer"}'
    FileClose $9
  ClearErrors
!macroend

; --- Madadgar: $R8 wali folder se chal rahe purane processes band
;     karo — pehle narmi se (CloseMainWindow), phir sirf unhi PIDs
;     ko Stop-Process -Force. Installer khud (PowerShell ka parent)
;     aur PowerShell khud kabhi band nahi hote. taskkill /T kabhi
;     nahi. TAG har insertion ke liye alag (label takrao na ho).
!macro sflowCloseProcesses TAG
  System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_OLD_DIR", t r8)'
  nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$d = $$env:SFLOW_OLD_DIR; if (-not $$d.EndsWith('\')) { $$d = $$d + '\' }; $$ex = @($$PID); $$me = Get-CimInstance Win32_Process -Filter $\"ProcessId=$$PID$\" -ErrorAction SilentlyContinue; if ($$me -and $$me.ParentProcessId) { $$ex += [int]$$me.ParentProcessId }; function Targets { @(Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.Name -eq 'S Flow Studio.exe' -and $$_.ExecutablePath.StartsWith($$d, 'CurrentCultureIgnoreCase') -and $$ex -notcontains [int]$$_.ProcessId }) }; $$t = Targets; foreach ($$x in $$t) { try { $$g = Get-Process -Id $$x.ProcessId -ErrorAction Stop; if ($$g.MainWindowHandle -ne 0) { [void]$$g.CloseMainWindow() } } catch {} }; for ($$i = 0; $$i -lt 16 -and (Targets).Count -gt 0; $$i++) { Start-Sleep -Milliseconds 500 }; $$t = Targets; foreach ($$x in $$t) { Stop-Process -Id $$x.ProcessId -Force -ErrorAction SilentlyContinue }; for ($$i = 0; $$i -lt 20 -and (Targets).Count -gt 0; $$i++) { Start-Sleep -Milliseconds 500 }; $$n = (Targets).Count; Write-Output $$n; if ($$n -gt 0) { exit 1 } else { exit 0 }$\""
  Pop $0
  Pop $1
  DetailPrint "Purani folder ke band na honay walay processes baqi: $1"
  Sleep 1000
!macroend

; --- Madadgar: guard — $R8 lambi path ho aur "S Flow Studio" par
;     khatam ho to $0 = "ok", warna $0 = "".
!macro sflowGuardOldDir TAG
  ; 0.1.15: user disk/folder khud chun sakta hai (D:\Apps, E:\SFlow
  ; waghera) — naam "S Flow Studio" par khatam hona lazmi nahi.
  ; Guard ab ye hai: lambi path, drive root nahi, aur us folder mein
  ; asal "S Flow Studio.exe" maujood ho. Ghalat folder kabhi nahi.
  StrCpy $0 ""
  StrLen $R7 $R8
  IntCmp $R7 4 ${TAG}_guard_done ${TAG}_guard_done ${TAG}_guard_exe
  ${TAG}_guard_exe:
    ${if} ${FileExists} "$R8\S Flow Studio.exe"
      ; 0.1.17: shared folder (masalan D:\Software jahan dusri apps
      ; bhi hon) poora rename/delete kabhi nahi hoga. Folder mein
      ; hamari exe/uninstaller ke ilawa koi aur .exe ho to guard
      ; fail — install nayi alag folder mein jayegi, dusri apps
      ; aur un ki files bilkul nahi chhooi jayengi.
      System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_OLD_DIR", t r8)'
      nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$d = $$env:SFLOW_OLD_DIR; $$f = @(Get-ChildItem -LiteralPath $$d -File -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $$_.Name -notin @('S Flow Studio.exe','Uninstall S Flow Studio.exe') }); if ($$f.Count -gt 0) { exit 1 } else { exit 0 }$\""
      Pop $1
      Pop $2
      ${if} $1 == 0
        StrCpy $0 "ok"
      ${endif}
    ${endif}
  ${TAG}_guard_done:
!macroend


; --- 0.1.15 ASAL FIX: purani install jagah dhoondho, chahe disk koi
;     ho. Tarjeeh: (1) helper ka bheja SFLOW_INSTALL_DIR (chalti app
;     ki asal jagah), (2) HKCU InstallLocation, (3) HKLM
;     InstallLocation. Pehle oneClick installer sirf HKCU dekhta tha;
;     purani assisted install all-users (HKLM) + dusri disk par ho to
;     naya C: par lag jata tha aur purana dusri disk se khulta rehta
;     tha — update lagi hui nazar hi nahi aati thi. /D= wazeh diya ho
;     to wahi jeetega. $sflowPrevDir = purani jagah (exe pakki ho to).
!macro sflowResolvePrevDir TAG
  StrCpy $sflowPrevDir ""
  StrCpy $sflowExplicitDir ""
  !insertmacro GetDParameter $R5
  ${if} $R5 != ""
    StrCpy $sflowExplicitDir $R5
  ${endif}
  ReadEnvStr $R5 "SFLOW_INSTALL_DIR"
  ${if} $R5 != ""
  ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
    StrCpy $sflowPrevDir $R5
  ${endif}
  ${if} $sflowPrevDir == ""
    ReadRegStr $R5 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R5 != ""
    ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
      StrCpy $sflowPrevDir $R5
    ${endif}
  ${endif}
  ${if} $sflowPrevDir == ""
    ReadRegStr $R5 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R5 != ""
    ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
      StrCpy $sflowPrevDir $R5
    ${endif}
  ${endif}
  ; 0.1.16: purana GUID (0.1.15 tak) alag registry key par hai —
  ; naya GUID atke hue purane installer ke mutex se bhi bachata hai.
  ${if} $sflowPrevDir == ""
    ReadRegStr $R5 HKCU "Software\d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44" InstallLocation
    ${if} $R5 != ""
    ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
      StrCpy $sflowPrevDir $R5
    ${endif}
  ${endif}
  ${if} $sflowPrevDir == ""
    ReadRegStr $R5 HKLM "Software\d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44" InstallLocation
    ${if} $R5 != ""
    ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
      StrCpy $sflowPrevDir $R5
    ${endif}
  ${endif}
  ${if} $sflowPrevDir == ""
    ReadRegStr $R5 HKCU "Software\d134d84b-ecdc-5601-826e-150f4c1061fa" InstallLocation
    ${if} $R5 != ""
    ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
      StrCpy $sflowPrevDir $R5
    ${endif}
  ${endif}
  ${if} $sflowPrevDir == ""
    ReadRegStr $R5 HKLM "Software\d134d84b-ecdc-5601-826e-150f4c1061fa" InstallLocation
    ${if} $R5 != ""
    ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
      StrCpy $sflowPrevDir $R5
    ${endif}
  ${endif}
  ; 0.1.16: InstallLocation na mile to UninstallString aur shortcut
  ; target se asal jagah (purana + naya GUID, HKCU + HKLM, Desktop /
  ; Start Menu / Public). Sirf wahi folder jahan asal exe maujood ho.
  ${if} $sflowPrevDir == ""
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$dirs=@(); foreach($$h in @('HKCU:','HKLM:')){ foreach($$g in @('d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44','d134d84b-ecdc-5601-826e-150f4c1061fa','${APP_GUID}')){ try{ $$u=(Get-ItemProperty -Path ($$h+'\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+$$g) -ErrorAction Stop).UninstallString; if($$u -match '^\"([^\"]+)\"'){ $$dirs+=Split-Path $$matches[1] -Parent } }catch{} } }; try{ $$sh=New-Object -ComObject WScript.Shell; foreach($$lnk in @((Join-Path $$env:USERPROFILE 'Desktop\\S Flow Studio.lnk'),(Join-Path $$env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\S Flow Studio.lnk'),(Join-Path $$env:PUBLIC 'Desktop\\S Flow Studio.lnk'))){ if(Test-Path $$lnk){ $$tp=$$sh.CreateShortcut($$lnk).TargetPath; if($$tp){ $$dirs+=Split-Path $$tp -Parent } } } }catch{}; foreach($$d in $$dirs){ if($$d -and (Test-Path (Join-Path $$d 'S Flow Studio.exe'))){ Write-Output $$d; exit 0 } }; exit 1$\""
    Pop $0
    Pop $R5
    ${if} $0 == 0
    ${andIf} $R5 != ""
    ${andIf} ${FileExists} "$R5\S Flow Studio.exe"
      StrCpy $sflowPrevDir $R5
    ${endif}
  ${endif}
  !insertmacro sflowLog "resolve prev=[$sflowPrevDir] instdir=[$INSTDIR] explicit=[$sflowExplicitDir]"
  ${if} $sflowPrevDir != ""
  ${andIf} $sflowExplicitDir == ""
  ${andIf} $sflowSideBySide != "1"
    StrCpy $INSTDIR $sflowPrevDir
    StrCpy $appExe "$INSTDIR\S Flow Studio.exe"
    DetailPrint "Purani install jagah mil gayi, update wahin lagegi: $INSTDIR"
  ${endif}
!macroend

; --- Preflight: disk jagah + Temp/install likhai + WinShell extract.
;     Fail par Roman Urdu wajah, Retry ya ruk jao. Kuch delete nahi.
!macro sflowPreflight TAG
  ${TAG}_preflight_start:
    ; 1) Khaali jagah: install drive 700 MB, Temp drive 350 MB,
    ;    ek hi drive ho to kul 1000 MB (nayi app ~503 MB + package)
    System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_INST_DIR", t "$INSTDIR")'
    System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_TEMP_DIR", t "$TEMP")'
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$i = $$env:SFLOW_INST_DIR; $$t = $$env:SFLOW_TEMP_DIR; function FreeMB($$p) { $$r = [IO.Path]::GetPathRoot($$p); if (-not $$r) { $$r = $$env:SystemDrive }; return [math]::Floor(([IO.DriveInfo]::new($$r)).AvailableFreeSpace / 1MB) }; $$fi = FreeMB $$i; $$ft = FreeMB $$t; Write-Output ($$fi.ToString() + ' ' + $$ft.ToString()); if ([IO.Path]::GetPathRoot($$i) -eq [IO.Path]::GetPathRoot($$t)) { if ($$fi -lt 750) { exit 3 } } else { if ($$fi -lt 550) { exit 3 }; if ($$ft -lt 250) { exit 4 } }; exit 0$\""
    Pop $0
    Pop $1
    IntCmp $0 3 ${TAG}_disk_low
    IntCmp $0 4 ${TAG}_temp_low
    Goto ${TAG}_disk_ok
  ${TAG}_disk_low:
    ${if} ${Silent}
      DetailPrint "Jagah kam hai lekin silent update rukegi nahi, koshish jaari hai."
      Goto ${TAG}_disk_ok
    ${endif}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Computer mein jagah kam hai. S Flow Studio lagane ke liye takreeban 750 MB khaali jagah chahiye (abhi drives par khaali MB: $1). Kuch jagah khaali karke Retry dabayen. Cancel karne par purani S Flow Studio aur aap ke accounts bilkul mehfooz rahenge." /SD IDCANCEL IDRETRY ${TAG}_preflight_start
    Quit
  ${TAG}_temp_low:
    ${if} ${Silent}
      DetailPrint "Temp jagah kam hai lekin silent update rukegi nahi."
      Goto ${TAG}_disk_ok
    ${endif}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Computer ki Temp wali drive par jagah kam hai. Takreeban 250 MB khaali jagah chahiye (abhi drives par khaali MB: $1). Kuch jagah khaali karke Retry dabayen. Cancel karne par purani S Flow Studio aur aap ke accounts bilkul mehfooz rahenge." /SD IDCANCEL IDRETRY ${TAG}_preflight_start
    Quit
  ${TAG}_disk_ok:
    ; 2) Temp mein .dll test-file (antivirus/lock pehle pakra jaye)
    StrCpy $R6 0
  ${TAG}_temp_test:
    ClearErrors
    FileOpen $2 "$TEMP\sflow-preflight.dll" w
    IfErrors ${TAG}_temp_retry
    FileWrite $2 "sflow"
    FileClose $2
    IfFileExists "$TEMP\sflow-preflight.dll" ${TAG}_temp_ok ${TAG}_temp_retry
  ${TAG}_temp_retry:
    IntOp $R6 $R6 + 1
    IntCmp $R6 5 ${TAG}_temp_fail ${TAG}_temp_sleep ${TAG}_temp_fail
  ${TAG}_temp_sleep:
    Sleep 1000
    Goto ${TAG}_temp_test
  ${TAG}_temp_fail:
    ${if} ${Silent}
      DetailPrint "Temp test fail hai lekin silent update rukegi nahi."
      Goto ${TAG}_temp_ok
    ${endif}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Computer ki Temp jagah mein file nahi likhi ja rahi. Antivirus rok raha ho sakta hai ya Temp folder band hai. Computer restart karke, antivirus mein ijazat de kar Retry dabayen. Cancel karne par purani S Flow Studio aur aap ke accounts bilkul mehfooz rahenge." /SD IDCANCEL IDRETRY ${TAG}_preflight_start
    Quit
  ${TAG}_temp_ok:
    Delete "$TEMP\sflow-preflight.dll"
    ; 3) Install folder mein likhai ki jaanch
    CreateDirectory "$INSTDIR"
    StrCpy $R6 0
  ${TAG}_inst_test:
    ClearErrors
    FileOpen $2 "$INSTDIR\sflow-preflight.tmp" w
    IfErrors ${TAG}_inst_retry
    FileWrite $2 "sflow"
    FileClose $2
    IfFileExists "$INSTDIR\sflow-preflight.tmp" ${TAG}_inst_ok ${TAG}_inst_retry
  ${TAG}_inst_retry:
    IntOp $R6 $R6 + 1
    IntCmp $R6 5 ${TAG}_inst_fail ${TAG}_inst_sleep ${TAG}_inst_fail
  ${TAG}_inst_sleep:
    Sleep 1000
    Goto ${TAG}_inst_test
  ${TAG}_inst_fail:
    ; Rukna nahi: purani folder band/lock hai to nayi folder fallback
    ; install section mein khud chun li jayegi.
    StrCpy $sflowInstLocked "1"
    DetailPrint "Purani install folder band hai, nayi folder mein install hoga."
    Goto ${TAG}_inst_locked
  ${TAG}_inst_locked:
  ${TAG}_inst_ok:
    Delete "$INSTDIR\sflow-preflight.tmp"
    ; 4) WinShell plugin pehle hi extract karwa lo (be-zarar call):
    ;    extract fail hona ho to purani app chhoone se pehle ho jaye
    ClearErrors
    WinShell::UninstShortcut "$TEMP\sflow-preflight-nonexistent.lnk"
    ClearErrors
!macroend

; --- Backup delete (sirf nayi install pakki honay ke baad).
!macro sflowDeleteBackup TAG
  ${if} $sflowBackupDir != ""
    StrCpy $R6 0
    ${TAG}_del_loop:
      ClearErrors
      RMDir /r "$sflowBackupDir"
      IfFileExists "$sflowBackupDir\*.*" 0 ${TAG}_del_done
      IntOp $R6 $R6 + 1
      IntCmp $R6 10 ${TAG}_del_done ${TAG}_del_sleep ${TAG}_del_done
    ${TAG}_del_sleep:
      Sleep 1000
      Goto ${TAG}_del_loop
    ${TAG}_del_done:
      DetailPrint "Purani backup saaf ho gayi."
  ${endif}
!macroend

; --- Bahaali: nayi exe na ho aur backup ho to purani app wapas.
;     $R8 = purani jagah, $sflowBackupDir = backup folder.
!macro sflowRestoreBackup TAG
  ${if} $sflowBackupDir != ""
  ${andIf} ${FileExists} "$sflowBackupDir\S Flow Studio.exe"
  ${andIfNot} ${FileExists} "$R8\S Flow Studio.exe"
    !insertmacro sflowGuardOldDir ${TAG}g
    ${if} $0 == "ok"
      RMDir /r "$R8"
    ${endif}
    StrCpy $R6 0
    ${TAG}_restore_loop:
      ClearErrors
      Rename "$sflowBackupDir" "$R8"
      IfFileExists "$R8\S Flow Studio.exe" ${TAG}_restore_done ${TAG}_restore_retry
    ${TAG}_restore_retry:
      IntOp $R6 $R6 + 1
      IntCmp $R6 30 ${TAG}_restore_done ${TAG}_restore_sleep ${TAG}_restore_done
    ${TAG}_restore_sleep:
      Sleep 1000
      Goto ${TAG}_restore_loop
    ${TAG}_restore_done:
      DetailPrint "Purani S Flow Studio wapas rakh di gayi hai."
  ${endif}
!macroend

; --- Nayi alag folder fallback: $R8 purani folder band/lock ho to
;     saath wali nayi folder chun lo jo khaali ho aur likhi ja sake.
;     $INSTDIR wahi ho jata hai, shortcut/registry wahi point karte
;     hain. Rukna kabhi nahi — 99 tak naam try hote hain.
!macro sflowPickFallback TAG
  StrCpy $R6 1
  ${TAG}_pick_loop:
    ${if} $R6 == 1
      StrCpy $R7 "$R8-0.1.20"
    ${else}
      StrCpy $R7 "$R8-0.1.20-$R6"
    ${endif}
    IfFileExists "$R7\*.*" ${TAG}_pick_next ${TAG}_pick_try
  ${TAG}_pick_try:
    CreateDirectory "$R7"
    ClearErrors
    FileOpen $2 "$R7\sflow-preflight.tmp" w
    IfErrors ${TAG}_pick_next
    FileWrite $2 "sflow"
    FileClose $2
    IfFileExists "$R7\sflow-preflight.tmp" ${TAG}_pick_ok ${TAG}_pick_next
  ${TAG}_pick_next:
    IntOp $R6 $R6 + 1
    IntCmp $R6 99 ${TAG}_pick_last ${TAG}_pick_loop ${TAG}_pick_last
  ${TAG}_pick_last:
    StrCpy $R7 "$R8-0.1.20-$R6"
    CreateDirectory "$R7"
  ${TAG}_pick_ok:
    Delete "$R7\sflow-preflight.tmp"
    StrCpy $INSTDIR $R7
    StrCpy $appExe "$INSTDIR\S Flow Studio.exe"
    StrCpy $sflowFallback "1"
    DetailPrint "Purani folder band thi, is liye nayi folder mein install ho raha hai: $INSTDIR"
!macroend

; --- Purana uninstaller raaste se hatao (fallback mein): warna wo
;     band folder par error dialog dega. Asal string mehfooz rakho
;     taake install fail ho to wapas lag jaye; nayi install apni
;     registry khud likhti hai. Accounts/userData nahi chhoota.
!ifndef BUILD_UNINSTALLER
!macro sflowDisableOldUninstaller TAG
  ReadRegStr $sflowOldUninstallString HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" UninstallString
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" UninstallString
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" UninstallString
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44" UninstallString
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44" UninstallString
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\d134d84b-ecdc-5601-826e-150f4c1061fa" UninstallString
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\d134d84b-ecdc-5601-826e-150f4c1061fa" UninstallString
!macroend

!macro sflowRestoreOldUninstaller TAG
  StrCmp $sflowOldUninstallString "" ${TAG}_restore_skip
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" UninstallString $sflowOldUninstallString
  ${TAG}_restore_skip:
!macroend
!endif

; --- 0.1.14: purani nakam koshishon ki copies saaf karo. Har
;     .sflow-old backup / fallback folder ~500 MB khata tha; kai
;     koshishon ke baad disk bhar kar preflight install rok deta tha.
;     Sirf saath wali apni copies, maujooda install kabhi nahi,
;     accounts/userData kabhi nahi. Maujooda exe ho tabhi saaf karo
;     (exe na ho to backup bahaali ke kaam aa sakta hai).
!macro sflowCleanupStaleCopies TAG
  ${if} $R8 != ""
  ${andIf} ${FileExists} "$R8\S Flow Studio.exe"
    System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_OLD_DIR", t r8)'
    System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_INST_DIR", t "$INSTDIR")'
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$old = $$env:SFLOW_OLD_DIR; $$inst = $$env:SFLOW_INST_DIR; $$running = @(Get-CimInstance Win32_Process -Filter \"Name='S Flow Studio.exe'\" -ErrorAction SilentlyContinue | ForEach-Object { Split-Path $$_.ExecutablePath -Parent }); $$parent = Split-Path $$old -Parent; if ($$parent) { Get-ChildItem -LiteralPath $$parent -Directory -ErrorAction SilentlyContinue | Where-Object { $$_.Name -match '^S Flow Studio(\.sflow-old.*|-0\.1\.\d+.*)$$' -and $$_.FullName -ne $$old -and $$_.FullName -ne $$inst -and $$running -notcontains $$_.FullName } | ForEach-Object { Remove-Item -LiteralPath $$_.FullName -Recurse -Force -ErrorAction SilentlyContinue } }; exit 0$\""
    Pop $0
    Pop $1
    DetailPrint "Purani nakam copies saaf kar di gayi hain."
  ${endif}
!macroend

; A. Sab se pehle: pichli nakami ki bahaali, app band honay ka
;    intezar, phir preflight. Kuch delete nahi hota.
!macro customInit
  StrCpy $sflowBackupDir ""
  StrCpy $sflowOldDir ""
  StrCpy $sflowFallback ""
  StrCpy $sflowInstLocked ""
  StrCpy $sflowOldUninstallString ""
  StrCpy $sflowPrevDir ""
  StrCpy $sflowExplicitDir ""
  StrCpy $sflowSideBySide ""
  !insertmacro sflowResultJson "installer-started" 0
  !insertmacro sflowResolvePrevDir sflowinitresolve
  ; 0.1.20 SIDE-BY-SIDE (Zafar demand: software khula rahe aur
  ; update ho jaye): silent update purani folder ko chhoota hi
  ; nahi — nayi alag folder (purani ke saath wali -0.1.20) mein
  ; install, shortcut/registry nayi jagah. Purani app khuli ho
  ; to bhi files lock nahi hotin, koi process band nahi hota.
  ; Pehli hop (purana helper app band karke installer chalaye)
  ; par bhi yahi hoga aur template nayi app ek dafa kholega.
  ${if} ${Silent}
  ${andIf} $sflowExplicitDir == ""
  ${andIf} $sflowPrevDir != ""
    StrCpy $R8 $sflowPrevDir
    !insertmacro sflowPickFallback sflowinitside
    StrCpy $sflowSideBySide "1"
    !insertmacro sflowDisableOldUninstaller sflowinitside2
    !insertmacro sflowLog "side-by-side instdir=[$INSTDIR] old=[$sflowPrevDir]"
  ${endif}
  StrCpy $R8 $sflowPrevDir
  ${if} $R8 == ""
    StrCpy $R8 $INSTDIR
  ${endif}
  ${if} $R8 != ""
  ${andIfNot} ${FileExists} "$R8\S Flow Studio.exe"
  ${andIf} ${FileExists} "$R8.sflow-old\S Flow Studio.exe"
    StrCpy $sflowBackupDir "$R8.sflow-old"
    !insertmacro sflowRestoreBackup sflowinit
    StrCpy $sflowBackupDir ""
  ${endif}
  !insertmacro sflowCleanupStaleCopies sflowinitclean
  ${if} $sflowSideBySide == "1"
    ; Khuli app ko band nahi karna, intezar bhi nahi.
    !insertmacro sflowPreflight sflowinitsidepf
    Goto sflow_init_done
  ${endif}
  StrCpy $R9 0
  sflow_init_wait:
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"if (@(Get-Process -Name 'S Flow Studio' -ErrorAction SilentlyContinue).Count -gt 0) { exit 1 } else { exit 0 }$\""
    Pop $0
    Pop $1
    IntCmp $0 0 sflow_init_closed
    IntOp $R9 $R9 + 1
    IntCmp $R9 15 sflow_init_closed sflow_init_sleep sflow_init_closed
  sflow_init_sleep:
    Sleep 1000
    Goto sflow_init_wait
  sflow_init_closed:
    ; App phir bhi chal rahi ho (user ne dobara khol li ho) to sirf
    ; install folder ke processes band karo, installer/parent kabhi nahi.
    !insertmacro sflowCloseProcesses sflowinitclose
    ${if} $INSTDIR != $R8
      StrCpy $R8 $INSTDIR
      !insertmacro sflowCloseProcesses sflowinitclose2
      StrCpy $R8 $sflowPrevDir
    ${endif}
    Sleep 1000
    !insertmacro sflowPreflight sflowinitpf
  sflow_init_done:
!macroend

; B. Install section mein, purana uninstaller chalne se pehle:
;    preflight dobara, processes ka intezar, purani folder backup
;    mein Rename (delete nahi).
;    (Uninstaller build mein sirf intezar, delete nahi.)
!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    StrCpy $R9 0
    sflow_un_wait:
      nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"if (@(Get-Process -Name 'S Flow Studio' -ErrorAction SilentlyContinue).Count -gt 0) { exit 1 } else { exit 0 }$\""
      Pop $0
      Pop $1
      IntCmp $0 0 sflow_un_closed
      IntOp $R9 $R9 + 1
      IntCmp $R9 30 sflow_un_closed sflow_un_sleep sflow_un_closed
    sflow_un_sleep:
      Sleep 1000
      Goto sflow_un_wait
    sflow_un_closed:
      Sleep 1000
  !else
    !insertmacro sflowResolvePrevDir sflowcheckresolve
    ${if} $sflowSideBySide == "1"
      !insertmacro sflowPreflight sflowchecksidepf
      StrCpy $sflowOldDir $sflowPrevDir
      !insertmacro sflowLog "check side-by-side instdir=[$INSTDIR] old=[$sflowOldDir]"
      Goto sflow_backup_done
    ${endif}
    !insertmacro sflowPreflight sflowcheckpf
    StrCpy $R8 $sflowPrevDir
    ${if} $R8 == ""
      StrCpy $R8 $INSTDIR
    ${endif}
    StrCpy $sflowOldDir $R8
    ; Purani folder se chal rahe processes pehle band karo (sirf wahi)
    !insertmacro sflowCloseProcesses sflowcheck
    ${ifNot} ${FileExists} "$R8\*.*"
      ${if} ${FileExists} "$R8.sflow-old\S Flow Studio.exe"
        StrCpy $sflowBackupDir "$R8.sflow-old"
      ${endif}
      Goto sflow_backup_done
    ${endif}
    ; Sirf wazeh /D= par nayi jagah; warna update purani jagah par
    ; hi lagegi (resolve ne $INSTDIR wahi kar diya hai).
    ${if} $INSTDIR != $R8
    ${andIf} $sflowExplicitDir != ""
      StrCpy $sflowFallback "1"
      !insertmacro sflowDisableOldUninstaller sflowchecknew
      Goto sflow_backup_done
    ${endif}
    ; Preflight mein purani folder likhi hi nahi gayi: seedha nayi folder
    ${if} $sflowInstLocked == "1"
      !insertmacro sflowPickFallback sflowchecklock
      !insertmacro sflowDisableOldUninstaller sflowchecklock2
      Goto sflow_backup_done
    ${endif}
    !insertmacro sflowGuardOldDir sflowcheckg
    ${if} $0 != "ok"
      ; Naam aam wala nahi: rename ka risk nahi, nayi folder fallback
      !insertmacro sflowPickFallback sflowcheckguard
      !insertmacro sflowDisableOldUninstaller sflowcheckguard2
      Goto sflow_backup_done
    ${endif}
    StrCpy $sflowBackupDir "$R8.sflow-old"
    StrCpy $R6 1
    sflow_backup_name_loop:
      IfFileExists "$sflowBackupDir\*.*" 0 sflow_backup_rename
      IntOp $R6 $R6 + 1
      StrCpy $sflowBackupDir "$R8.sflow-old-$R6"
      IntCmp $R6 10 sflow_backup_rename sflow_backup_name_loop sflow_backup_rename
    sflow_backup_rename:
      StrCpy $R6 0
    sflow_backup_loop:
      ClearErrors
      Rename "$R8" "$sflowBackupDir"
      IfFileExists "$sflowBackupDir\S Flow Studio.exe" sflow_backup_done sflow_backup_retry
      IfFileExists "$R8\*.*" sflow_backup_retry sflow_backup_done
    sflow_backup_retry:
      ; Har chand second baad processes dobara band karke try karo
      IntOp $R6 $R6 + 1
      IntCmp $R6 20 sflow_backup_fallback sflow_backup_sleep sflow_backup_fallback
    sflow_backup_sleep:
      Sleep 1000
      IntOp $R7 $R6 % 5
      IntCmp $R7 0 sflow_backup_reclose sflow_backup_loop sflow_backup_loop
    sflow_backup_reclose:
      !insertmacro sflowCloseProcesses sflowcheckre
      Goto sflow_backup_loop
    sflow_backup_fallback:
      ; Lock phir bhi hai: RUKNA NAHI — nayi alag folder mein install.
      ; Purani folder wahin mehfooz, nayi pakki honay par saaf hogi.
      StrCpy $sflowBackupDir ""
      !insertmacro sflowPickFallback sflowcheckfb
      !insertmacro sflowDisableOldUninstaller sflowcheckfb2
    sflow_backup_done:
      !insertmacro sflowLog "check instdir=[$INSTDIR] old=[$sflowOldDir] fallback=[$sflowFallback] backup=[$sflowBackupDir] locked=[$sflowInstLocked]"
      DetailPrint "Install jaari hai."
  !endif
!macroend

; C. Purana uninstaller fail ho jaye to jaanch: backup ban chuka ho
;    ya purani exe jagah par na ho to install jaari; warna ruko.
!macro customUnInstallCheck
  ; Fallback (nayi folder) mein purana uninstaller jo bhi kahe,
  ; install jaari rahegi — error dialog kabhi nahi.
  ${if} $sflowFallback == "1"
    ClearErrors
    Return
  ${endif}
  IfErrors 0 sflow_check_result
    ClearErrors
    Return
  sflow_check_result:
    ${if} $R0 == 0
      Return
    ${endif}
    StrCpy $R8 $sflowOldDir
    ${if} $R8 == ""
      ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${endif}
    ${if} $R8 == ""
      ReadRegStr $R8 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${endif}
    ${ifNot} ${FileExists} "$R8\S Flow Studio.exe"
      DetailPrint "Purani files backup mein hain, install jaari hai."
      Return
    ${endif}
    ; Aakhri raasta bhi rukna nahi: abhi nayi folder chun kar wahi
    ; install karo (files abhi nikalni hain, $INSTDIR badal sakta hai).
    !insertmacro sflowCloseProcesses sflowchecklast
    !insertmacro sflowPickFallback sflowchecklast2
    ClearErrors
!macroend

; D. Nayi files lagne ke baad: exe pakki ho to backup delete,
;    na ho to purani app bahaal.
!macro customInstall
  ${if} ${FileExists} "$INSTDIR\S Flow Studio.exe"
    !insertmacro sflowDeleteBackup sflowinstall
    ${if} $sflowFallback == "1"
    ${andIf} $sflowOldDir != ""
    ${andIf} $sflowOldDir != $INSTDIR
    ${andIf} ${FileExists} "$sflowOldDir\*.*"
      ; Nayi install pakki hai, ab purani band folder saaf karne ki
      ; koshish: processes band, folder backup mein rename, phir
      ; delete; lock files alag alag rename karke dobara delete.
      ; Na saaf ho to wahin reh jaye — nayi app chalti rahegi.
      ; Guard: sirf "S Flow Studio" par khatam honay wali lambi path
      ; hi saaf hogi; Program Files wali purani copy bina admin ke
      ; chhoona bhi nahi (wahin reh jaye, shortcut nayi par hai).
      ; 0.1.20: purani app abhi khuli ho (side-by-side) to us ki
      ; folder bilkul nahi chhooni — agli update saaf kar degi.
      System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_OLD_DIR", t "$sflowOldDir")'
      nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$d = $$env:SFLOW_OLD_DIR; $$n = @(Get-CimInstance Win32_Process -Filter \"Name='S Flow Studio.exe'\" -ErrorAction SilentlyContinue | Where-Object { $$_.ExecutablePath -and (Split-Path $$_.ExecutablePath -Parent) -eq $$d }).Count; if ($$n -gt 0) { exit 1 } else { exit 0 }$\""
      Pop $0
      Pop $1
      ${if} $0 != 0
        Goto sflow_old_skip
      ${endif}
      StrCpy $R8 $sflowOldDir
      !insertmacro sflowGuardOldDir sflowinstallg
      ${if} $0 != "ok"
        Goto sflow_old_skip
      ${endif}
      StrLen $R6 "$PROGRAMFILES"
      StrCpy $R7 $sflowOldDir $R6
      StrCmp $R7 "$PROGRAMFILES" sflow_old_skip
      StrLen $R6 "$PROGRAMFILES64"
      StrCpy $R7 $sflowOldDir $R6
      StrCmp $R7 "$PROGRAMFILES64" sflow_old_skip
      StrCpy $R8 $sflowOldDir
      !insertmacro sflowCloseProcesses sflowinstallold
      StrCpy $sflowBackupDir "$sflowOldDir.sflow-old"
      StrCpy $R6 1
      sflow_old_name_loop:
        IfFileExists "$sflowBackupDir\*.*" 0 sflow_old_rename
        IntOp $R6 $R6 + 1
        StrCpy $sflowBackupDir "$sflowOldDir.sflow-old-$R6"
        IntCmp $R6 10 sflow_old_rename sflow_old_name_loop sflow_old_rename
      sflow_old_rename:
        ClearErrors
        Rename "$sflowOldDir" "$sflowBackupDir"
        IfFileExists "$sflowBackupDir\*.*" sflow_old_delete sflow_old_files
      sflow_old_files:
        System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_OLD_DIR", t "$sflowOldDir")'
        nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$d = $$env:SFLOW_OLD_DIR; Get-ChildItem -LiteralPath $$d -Force -ErrorAction SilentlyContinue | ForEach-Object { try { Rename-Item -LiteralPath $$_.FullName -NewName ($$_.Name + '.sflow-locked') -ErrorAction Stop } catch {} }; exit 0$\""
        Pop $0
        Pop $1
        StrCpy $sflowBackupDir $sflowOldDir
      sflow_old_delete:
        !insertmacro sflowDeleteBackup sflowinstallold2
        StrCpy $sflowBackupDir ""
      sflow_old_skip:
    ${endif}
    ${if} $sflowOldDir != ""
    ${andIf} ${FileExists} "$sflowOldDir.sflow-old\*.*"
      StrCpy $sflowBackupDir "$sflowOldDir.sflow-old"
      !insertmacro sflowDeleteBackup sflowinstall2
    ${endif}
    ; 0.1.15: purane all-users shortcut (Public Desktop/Start Menu)
    ; purani disk ki taraf ishara karte reh sakte hain — hata do taake
    ; sirf nayi jagah wala shortcut bache. HKLM registry bhi nayi
    ; jagah par karne ki koshish (admin na ho to khamoshi se chhodo).
    ${if} $installMode == "CurrentUser"
      SetShellVarContext all
      Delete "$DESKTOP\S Flow Studio.lnk"
      Delete "$SMPROGRAMS\S Flow Studio.lnk"
      SetShellVarContext current
      ClearErrors
      WriteRegStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$INSTDIR"
      WriteRegStr HKLM "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$INSTDIR\Uninstall S Flow Studio.exe" /currentuser'
      ClearErrors
    ${endif}
    ; 0.1.15: pehle ki nakam koshish se C: default jagah par pari
    ; copy (~500 MB) saaf karo, agar asal install kahin aur hai.
    System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_INST_DIR", t "$INSTDIR")'
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$inst = $$env:SFLOW_INST_DIR; $$running = @(Get-CimInstance Win32_Process -Filter \"Name='S Flow Studio.exe'\" -ErrorAction SilentlyContinue | ForEach-Object { Split-Path $$_.ExecutablePath -Parent }); $$root = Join-Path $$env:LOCALAPPDATA 'Programs'; if ($$root -and (Test-Path $$root)) { Get-ChildItem -LiteralPath $$root -Directory -ErrorAction SilentlyContinue | Where-Object { $$_.Name -match '^S Flow Studio(-0\.1\.\d+.*)?$$' -and $$_.FullName -ne $$inst -and $$running -notcontains $$_.FullName } | ForEach-Object { Remove-Item -LiteralPath $$_.FullName -Recurse -Force -ErrorAction SilentlyContinue } }; exit 0$\""
    Pop $0
    Pop $1
    !insertmacro sflowLog "installed instdir=[$INSTDIR] old=[$sflowOldDir] fallback=[$sflowFallback]"
    !insertmacro sflowResultJson "installer-finished" 0
    ; 0.1.16: shortcut zabardasti nayi jagah par. keepShortcuts ki
    ; wajah se purana shortcut purani disk par reh sakta tha, phir
    ; user wahi kholta aur purana version hi dikhta tha.
    SetShellVarContext current
    Delete "$DESKTOP\S Flow Studio.lnk"
    CreateShortCut "$DESKTOP\S Flow Studio.lnk" "$INSTDIR\S Flow Studio.exe" "" "$INSTDIR\S Flow Studio.exe" 0
    CreateDirectory "$SMPROGRAMS"
    Delete "$SMPROGRAMS\S Flow Studio.lnk"
    CreateShortCut "$SMPROGRAMS\S Flow Studio.lnk" "$INSTDIR\S Flow Studio.exe" "" "$INSTDIR\S Flow Studio.exe" 0
    ClearErrors
    ; Purani GUID registry bhi nayi jagah par, taake koi purana
    ; raasta purani disk ki taraf ishara na kare.
    WriteRegStr HKCU "Software\d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44" InstallLocation "$INSTDIR"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44" UninstallString '"$INSTDIR\Uninstall S Flow Studio.exe" /currentuser'
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44" DisplayVersion "0.1.20"
    WriteRegStr HKCU "Software\d134d84b-ecdc-5601-826e-150f4c1061fa" InstallLocation "$INSTDIR"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\d134d84b-ecdc-5601-826e-150f4c1061fa" UninstallString '"$INSTDIR\Uninstall S Flow Studio.exe" /currentuser'
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\d134d84b-ecdc-5601-826e-150f4c1061fa" DisplayVersion "0.1.20"
    ClearErrors
    ; 0.1.8: silent update install ke baad app khud wapas khule.
    ; Assisted installer silent mode mein finish-page wala run nahi
    ; chalata, is liye pehle app band hokar wapas nahi khulti thi.
    ; Files/registry/shortcut is point tak lag chuke hote hain.
    ${if} ${Silent}
      ; 0.1.14: wapas kholne se pehle purani/nayi folder se chalti
      ; koi app band karo, warna single-instance lock nayi app ko
      ; rok kar purana version hi saamne rakhta hai.
      ${if} $sflowSideBySide != "1"
        ${if} $sflowOldDir != ""
          StrCpy $R8 $sflowOldDir
          !insertmacro sflowCloseProcesses sflowinstallrelaunch
        ${endif}
        ${if} $INSTDIR != $sflowOldDir
          StrCpy $R8 $INSTDIR
          !insertmacro sflowCloseProcesses sflowinstallrelaunch2
        ${endif}
      ${endif}
      ; 0.1.19 PAKKI KHAMI (Zafar PC 2026-12-27: update download
      ; hui, app band hui, wapas nahi khuli): yahan pehle khud bhi
      ; ExecShellAsUser --updated chalti thi, phir electron-builder
      ; template ka doStartApp (--force-run par) DOBARA wahi exe
      ; --updated chalata tha. Dusri launch single-instance par
      ; nayi khuli app ko --updated dekh kar band kar deti thi.
      ; Helper ki relaunch bhi usi band honay wali khidki mein
      ; mar jati thi, aur 20s wali delayed relaunch mein
      ; -ArgumentList --updated bina quotes tha (PowerShell use
      ; parameter samajh kar ruk sakta hai) — is liye app wapas
      ; khulti hi nahi thi. Ab installer khud foran nahi kholta:
      ; template ka doStartApp ek hi relaunch karega. Neeche wala
      ; checker 20s + 20s par sirf tab kholta hai jab app chal
      ; hi nahi rahi ho — chalti app ko kabhi band nahi karta,
      ; aur --updated env se jata hai, quotes wala masla nahi.
      DetailPrint "S Flow Studio khud wapas khul rahi hai..."
      System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_NEW_EXE", t "$INSTDIR\S Flow Studio.exe")'
      System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_UPDATED_ARG", t "--updated")'
      Exec '"powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -Command "Start-Sleep -Seconds 20; if (-not (Get-Process -Name S?Flow?Studio -ErrorAction SilentlyContinue)) { Start-Process -FilePath $$env:SFLOW_NEW_EXE -ArgumentList $$env:SFLOW_UPDATED_ARG } else { Start-Sleep -Seconds 20; if (-not (Get-Process -Name S?Flow?Studio -ErrorAction SilentlyContinue)) { Start-Process -FilePath $$env:SFLOW_NEW_EXE -ArgumentList $$env:SFLOW_UPDATED_ARG } }"'
    ${endif}
  ${else}
    StrCpy $R8 $sflowOldDir
    !insertmacro sflowRestoreBackup sflowinstallr
    MessageBox MB_OK|MB_ICONEXCLAMATION "Nayi S Flow Studio sahi nahi lag saki, purani wali wapas rakh di gayi hai. Computer restart karke installer dobara chalayen. Aap ke accounts aur login mehfooz hain." /SD IDOK
  ${endif}
!macroend

; E. Install beech mein fail ho jaye to purani app bahaal karo.
;    Nayi exe ban chuki ho to nayi hi rakho, backup saaf karo.
!ifndef BUILD_UNINSTALLER
Function .onInstFailed
  !insertmacro sflowResultJson "installer-failed" 2
  ${if} $sflowFallback == "1"
  ${andIfNot} ${FileExists} "$INSTDIR\S Flow Studio.exe"
    !insertmacro sflowRestoreOldUninstaller sflowfailedreg
  ${endif}
  ${if} $sflowBackupDir != ""
    ${if} ${FileExists} "$INSTDIR\S Flow Studio.exe"
      !insertmacro sflowDeleteBackup sflowfailed
    ${else}
      StrCpy $R8 $sflowOldDir
      ${if} $R8 == ""
        StrCpy $R8 $INSTDIR
      ${endif}
      !insertmacro sflowRestoreBackup sflowfailedr
    ${endif}
  ${endif}
FunctionEnd
!endif
