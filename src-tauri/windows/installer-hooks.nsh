!macro NSIS_HOOK_POSTINSTALL
  ExecWait '"$INSTDIR\ace.exe" --ace-register-integrations' $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  IfFileExists "$INSTDIR\ace.exe" 0 ace_uninstall_cleanup_done
  ExecWait '"$INSTDIR\ace.exe" --ace-uninstall-cleanup' $0
  ace_uninstall_cleanup_done:
!macroend
