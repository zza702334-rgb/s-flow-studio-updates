; S Flow Studio — installer safety wait (0.1.2)
;
; Masla: purani app (0.1.0/0.1.1) update installer ko app khuli honay par
; hi chala deti thi aur 1.5 second baad band hoti thi. NSIS assisted
; installer us se pehle purani files uninstall karne lagta tha; chalti
; hui "S Flow Studio.exe" aur us ki dlls locked honay par error aata tha:
;   "Failed to uninstall old application files. Please try running the
;    installer again.: 2"
;
; Fix installer ke andar hai taake purani app se update aane par bhi kaam
; kare: customInit sab se pehle chalti hai (purani version uninstall honay
; se pehle) aur jab tak "S Flow Studio.exe" process chal raha ho, har
; second check karke zyada se zyada 90 second intezar karti hai. Process
; band ho jaye to 2 second aur ruk kar (file handles release honay ke
; liye) aage badhti hai. Timeout ho jaye to aadha install karne ke bajaye
; saaf message de kar ruk jati hai.
;
; Ye kisi process ko band/kill nahi karti (taskkill bilkul nahi) aur
; accounts/userData ko nahi chhooti — deleteAppDataOnUninstall=false
; package.json mein pehle se hai, is liye accounts aur login mehfooz
; rehte hain. Installer ka apna naam S-Flow-Studio-Setup-*.exe hai, wo
; is check mein nahi aata.

!macro customInit
  StrCpy $R9 0
  sflow_wait_for_app_close:
    nsExec::ExecToStack "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command $\"if (Get-Process -Name 'S Flow Studio' -ErrorAction SilentlyContinue) { exit 1 } else { exit 0 }$\""
    Pop $0
    Pop $1
    IntCmp $0 0 sflow_app_closed
    IntOp $R9 $R9 + 1
    IntCmp $R9 90 sflow_wait_timeout sflow_wait_sleep sflow_wait_timeout
  sflow_wait_sleep:
    Sleep 1000
    Goto sflow_wait_for_app_close
  sflow_wait_timeout:
    MessageBox MB_OK|MB_ICONEXCLAMATION "S Flow Studio abhi khula hai. Pehle S Flow Studio band karein, phir installer dobara chalayen. Aap ke accounts aur login mehfooz rahenge."
    Abort
  sflow_app_closed:
    Sleep 2000
!macroend
