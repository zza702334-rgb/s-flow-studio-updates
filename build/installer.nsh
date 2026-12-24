; S Flow Studio — installer safety (0.1.3)
;
; Masla: "Failed to uninstall old application files. Please try running
; the installer again.: 2" 0.1.2 ke wait-fix ke bawajood phir aaya.
;
; Deep check se wajahen:
; 1. Purana uninstaller (electron-builder un.atomicRMDir) har file ko
;    rename karke hatata hai; EK bhi file busy ho (chalti app/helper,
;    antivirus scan, ffmpeg/Real-ESRGAN child) to Abort kar deta hai.
;    NSIS Abort ka exit code 2 hota hai. Installer 5 dafa retry karke
;    phir wahi dialog dikha kar ruk jata hai.
; 2. electron-builder ka apna FIND_PROCESS PowerShell check ek akelay
;    process par .Count bug ki wajah se "app nahi chal rahi" samajh
;    leta hai, is liye leftover process band nahi hota.
; 3. Pehli nakam koshish ke baad install aadhi halat mein reh sakti hai
;    (kuch files gayab, uninstaller/registry baqi), phir har agli
;    koshish bhi exit 2 par rukti hai.
;
; 0.1.3 fix teen parat mein hai:
; A. customInit: app band honay ka intezar (0.1.2 wala, barqarar).
; B. customCheckAppRunning (install section mein purana uninstaller
;    chalne se PEHLE): install folder ke andar se chalne walay tamam
;    processes ka intezar (@(...).Count ke saath, akela process bhi
;    pakra jata hai), phir purani install folder ko retry ke saath
;    khud saaf karna (60 koshish, har second) taake busy-file par
;    Abort wala purana uninstaller raaste mein hi na aaye. Folder
;    gayab ho to purana uninstaller na milne par electron-builder
;    khud aage badh jata hai (handleUninstallResult IfErrors Return).
; C. customUnInstallCheck: purana uninstaller phir bhi fail ho to ek
;    dafa aur wait+clean karke dekho; purani exe gayab ho chuki ho to
;    install jaari rakho, warna saaf Roman Urdu wajah de kar ruko.
;
; Hifazat: koi process kill nahi hota (taskkill bilkul nahi), sirf
; intezar hota hai. Saaf sirf wahi folder hoti hai jo "S Flow Studio"
; par khatam ho aur lambi path ho — accounts/userData (Roaming) kabhi
; nahi chhoota, deleteAppDataOnUninstall=false barqarar hai.

; --- Madadgar: $R8 = purani install folder. Processes ka intezar,
;     phir folder retry-clean.
!macro sflowWaitAndCleanOldDir
  ; Path PowerShell ko environment variable se do (quotes ka masla nahi)
  System::Call 'kernel32::SetEnvironmentVariable(t "SFLOW_OLD_DIR", t r8)'

  ; 1) Install folder se chalne walay processes ka intezar (120 second)
  StrCpy $R6 0
  sflow_wait_loop:
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"$$d = $$env:SFLOW_OLD_DIR; if (@(Get-CimInstance Win32_Process | Where-Object { ($$_.Path -and $$_.Path.StartsWith($$d, 'CurrentCultureIgnoreCase')) -or $$_.Name -eq 'S Flow Studio.exe' }).Count -gt 0) { exit 1 } else { exit 0 }$\""
    Pop $0
    Pop $1
    IntCmp $0 0 sflow_processes_gone
    IntOp $R6 $R6 + 1
    IntCmp $R6 120 sflow_processes_gone sflow_wait_sleep sflow_processes_gone
  sflow_wait_sleep:
    Sleep 1000
    Goto sflow_wait_loop
  sflow_processes_gone:
    Sleep 2000

  ; 2) Guard: sirf "S Flow Studio" par khatam honay wali lambi path
  StrLen $R7 $R8
  IntCmp $R7 20 sflow_clean_done sflow_clean_done sflow_guard_suffix
  sflow_guard_suffix:
    StrCpy $0 $R8 13 -13
    StrCmp $0 "S Flow Studio" sflow_clean_retry sflow_clean_done

  ; 3) Folder retry-clean: busy file (antivirus waghera) ke liye
  ;    har second dobara koshish, zyada se zyada 60 second
  sflow_clean_retry:
    StrCpy $R6 0
  sflow_clean_loop:
    ClearErrors
    RMDir /r "$R8"
    IfFileExists "$R8\*.*" 0 sflow_clean_done
    IntOp $R6 $R6 + 1
    IntCmp $R6 60 sflow_clean_done sflow_clean_sleep sflow_clean_done
  sflow_clean_sleep:
    Sleep 1000
    Goto sflow_clean_loop
  sflow_clean_done:
!macroend

; A. Sab se pehle: app khuli ho to band honay ka intezar
!macro customInit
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
    MessageBox MB_OK|MB_ICONEXCLAMATION "S Flow Studio abhi khula hai. Pehle S Flow Studio band karein, phir installer dobara chalayen. Aap ke accounts aur login mehfooz rahenge."
    Abort
  sflow_init_closed:
    Sleep 2000
!macroend

; B. Install section mein, purana uninstaller chalne se pehle.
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
    ; Purani jagah registry se, warna maujooda $INSTDIR
    ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R8 == ""
      StrCpy $R8 $INSTDIR
    ${endif}
    !insertmacro sflowWaitAndCleanOldDir
  !endif
!macroend

; C. Purana uninstaller fail ho jaye to aakhri jaanch:
;    ek dafa aur wait+clean; purani exe gayab ho to install jaari.
!macro customUnInstallCheck
  IfErrors 0 sflow_check_result
    ; Uninstaller mila hi nahi (aadhi install) — aage badho
    ClearErrors
    Return
  sflow_check_result:
    ${if} $R0 == 0
      Return
    ${endif}
    ; Ek dafa aur koshish: processes ka intezar + folder clean
    ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R8 == ""
      StrCpy $R8 $INSTDIR
    ${endif}
    !insertmacro sflowWaitAndCleanOldDir
    ${ifNot} ${FileExists} "$R8\${APP_EXECUTABLE_FILENAME}"
      ; Purani files hat chuki hain, nayi install jaari rakho
      DetailPrint "Purani files saaf ho gayi hain, install jaari hai."
      Return
    ${endif}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Purani S Flow Studio files abhi band nahi ho sakin. S Flow Studio poori tarah band karke, computer restart karke phir installer chalayen. Aap ke accounts aur login mehfooz rahenge."
    SetErrorLevel 2
    Quit
!macroend
