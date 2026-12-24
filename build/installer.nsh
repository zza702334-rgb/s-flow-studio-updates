; S Flow Studio — installer safety (0.1.5)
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
!endif

; --- Madadgar: $R8 wali folder se chalne walay processes ka intezar.
;     TAG har insertion ke liye alag (label takrao na ho).
!macro sflowWaitProcesses TAG
  System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_OLD_DIR", t r8)'
  StrCpy $R6 0
  ${TAG}_wait_loop:
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$d = $$env:SFLOW_OLD_DIR; if (@(Get-CimInstance Win32_Process | Where-Object { ($$_.Path -and $$_.Path.StartsWith($$d, 'CurrentCultureIgnoreCase')) -or $$_.Name -eq 'S Flow Studio.exe' }).Count -gt 0) { exit 1 } else { exit 0 }$\""
    Pop $0
    Pop $1
    IntCmp $0 0 ${TAG}_processes_gone
    IntOp $R6 $R6 + 1
    IntCmp $R6 120 ${TAG}_processes_gone ${TAG}_wait_sleep ${TAG}_processes_gone
  ${TAG}_wait_sleep:
    Sleep 1000
    Goto ${TAG}_wait_loop
  ${TAG}_processes_gone:
    Sleep 2000
!macroend

; --- Madadgar: guard — $R8 lambi path ho aur "S Flow Studio" par
;     khatam ho to $0 = "ok", warna $0 = "".
!macro sflowGuardOldDir TAG
  StrCpy $0 ""
  StrLen $R7 $R8
  IntCmp $R7 20 ${TAG}_guard_done ${TAG}_guard_done ${TAG}_guard_suffix
  ${TAG}_guard_suffix:
    StrCpy $0 $R8 13 -13
    StrCmp $0 "S Flow Studio" ${TAG}_guard_ok ${TAG}_guard_bad
  ${TAG}_guard_bad:
    StrCpy $0 ""
    Goto ${TAG}_guard_done
  ${TAG}_guard_ok:
    StrCpy $0 "ok"
  ${TAG}_guard_done:
!macroend

; --- Preflight: disk jagah + Temp/install likhai + WinShell extract.
;     Fail par Roman Urdu wajah, Retry ya ruk jao. Kuch delete nahi.
!macro sflowPreflight TAG
  ${TAG}_preflight_start:
    ; 1) Khaali jagah: install drive 700 MB, Temp drive 350 MB,
    ;    ek hi drive ho to kul 1000 MB (nayi app ~503 MB + package)
    System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_INST_DIR", t "$INSTDIR")'
    System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_TEMP_DIR", t "$TEMP")'
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$i = $$env:SFLOW_INST_DIR; $$t = $$env:SFLOW_TEMP_DIR; function FreeMB($$p) { $$r = [IO.Path]::GetPathRoot($$p); if (-not $$r) { $$r = $$env:SystemDrive }; return [math]::Floor(([IO.DriveInfo]::new($$r)).AvailableFreeSpace / 1MB) }; $$fi = FreeMB $$i; $$ft = FreeMB $$t; Write-Output ($$fi.ToString() + ' ' + $$ft.ToString()); if ([IO.Path]::GetPathRoot($$i) -eq [IO.Path]::GetPathRoot($$t)) { if ($$fi -lt 1000) { exit 3 } } else { if ($$fi -lt 700) { exit 3 }; if ($$ft -lt 350) { exit 4 } }; exit 0$\""
    Pop $0
    Pop $1
    IntCmp $0 3 ${TAG}_disk_low
    IntCmp $0 4 ${TAG}_temp_low
    Goto ${TAG}_disk_ok
  ${TAG}_disk_low:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Computer mein jagah kam hai. S Flow Studio lagane ke liye takreeban 1000 MB khaali jagah chahiye (abhi drives par khaali MB: $1). Kuch jagah khaali karke Retry dabayen. Cancel karne par purani S Flow Studio aur aap ke accounts bilkul mehfooz rahenge." /SD IDCANCEL IDRETRY ${TAG}_preflight_start
    Quit
  ${TAG}_temp_low:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Computer ki Temp wali drive par jagah kam hai. Takreeban 350 MB khaali jagah chahiye (abhi drives par khaali MB: $1). Kuch jagah khaali karke Retry dabayen. Cancel karne par purani S Flow Studio aur aap ke accounts bilkul mehfooz rahenge." /SD IDCANCEL IDRETRY ${TAG}_preflight_start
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
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Install wali jagah mein file nahi likhi ja rahi. Antivirus rok raha ho sakta hai ya folder band hai. Computer restart karke Retry dabayen. Cancel karne par purani S Flow Studio aur aap ke accounts bilkul mehfooz rahenge." /SD IDCANCEL IDRETRY ${TAG}_preflight_start
    Quit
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

; A. Sab se pehle: pichli nakami ki bahaali, app band honay ka
;    intezar, phir preflight. Kuch delete nahi hota.
!macro customInit
  StrCpy $sflowBackupDir ""
  StrCpy $sflowOldDir ""
  ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $R8 != ""
  ${andIfNot} ${FileExists} "$R8\S Flow Studio.exe"
  ${andIf} ${FileExists} "$R8.sflow-old\S Flow Studio.exe"
    StrCpy $sflowBackupDir "$R8.sflow-old"
    !insertmacro sflowRestoreBackup sflowinit
    StrCpy $sflowBackupDir ""
  ${endif}
  StrCpy $R9 0
  sflow_init_wait:
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"if (@(Get-Process -Name 'S Flow Studio' -ErrorAction SilentlyContinue).Count -gt 0) { exit 1 } else { exit 0 }$\""
    Pop $0
    Pop $1
    IntCmp $0 0 sflow_init_closed
    IntOp $R9 $R9 + 1
    IntCmp $R9 90 sflow_init_timeout sflow_init_sleep sflow_init_timeout
  sflow_init_sleep:
    Sleep 1000
    Goto sflow_init_wait
  sflow_init_timeout:
    MessageBox MB_OK|MB_ICONEXCLAMATION "S Flow Studio abhi khula hai. Pehle S Flow Studio band karein, phir installer dobara chalayen. Aap ke accounts aur login mehfooz rahenge." /SD IDOK
    Quit
  sflow_init_closed:
    Sleep 2000
    !insertmacro sflowPreflight sflowinitpf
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
    !insertmacro sflowPreflight sflowcheckpf
    ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R8 == ""
      StrCpy $R8 $INSTDIR
    ${endif}
    StrCpy $sflowOldDir $R8
    !insertmacro sflowWaitProcesses sflowcheck
    ${ifNot} ${FileExists} "$R8\*.*"
      ${if} ${FileExists} "$R8.sflow-old\S Flow Studio.exe"
        StrCpy $sflowBackupDir "$R8.sflow-old"
      ${endif}
      Goto sflow_backup_done
    ${endif}
    !insertmacro sflowGuardOldDir sflowcheckg
    ${if} $0 != "ok"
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
      IntOp $R6 $R6 + 1
      IntCmp $R6 60 sflow_backup_fail sflow_backup_sleep sflow_backup_fail
    sflow_backup_sleep:
      Sleep 1000
      Goto sflow_backup_loop
    sflow_backup_fail:
      MessageBox MB_OK|MB_ICONEXCLAMATION "Purani S Flow Studio files abhi band nahi ho sakin, is liye install rok di gayi hai aur purani app wahin mehfooz hai. S Flow Studio poori tarah band karke, computer restart karke phir installer chalayen. Aap ke accounts aur login mehfooz rahenge." /SD IDOK
      SetErrorLevel 2
      Quit
    sflow_backup_done:
      DetailPrint "Purani S Flow Studio backup mein mehfooz hai."
  !endif
!macroend

; C. Purana uninstaller fail ho jaye to jaanch: backup ban chuka ho
;    ya purani exe jagah par na ho to install jaari; warna ruko.
!macro customUnInstallCheck
  IfErrors 0 sflow_check_result
    ClearErrors
    Return
  sflow_check_result:
    ${if} $R0 == 0
      Return
    ${endif}
    ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R8 == ""
      StrCpy $R8 $INSTDIR
    ${endif}
    ${ifNot} ${FileExists} "$R8\S Flow Studio.exe"
      DetailPrint "Purani files backup mein hain, install jaari hai."
      Return
    ${endif}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Purani S Flow Studio files abhi band nahi ho sakin, is liye install rok di gayi hai aur purani app wahin mehfooz hai. S Flow Studio poori tarah band karke, computer restart karke phir installer chalayen. Aap ke accounts aur login mehfooz rahenge." /SD IDOK
    SetErrorLevel 2
    Quit
!macroend

; D. Nayi files lagne ke baad: exe pakki ho to backup delete,
;    na ho to purani app bahaal.
!macro customInstall
  ${if} ${FileExists} "$INSTDIR\S Flow Studio.exe"
    !insertmacro sflowDeleteBackup sflowinstall
    ${if} $sflowOldDir != ""
    ${andIf} ${FileExists} "$sflowOldDir.sflow-old\*.*"
      StrCpy $sflowBackupDir "$sflowOldDir.sflow-old"
      !insertmacro sflowDeleteBackup sflowinstall2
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
