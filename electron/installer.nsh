; Validate the bundled runtime before completing a Procurator installation.
!macro customInstall
  IfFileExists "$INSTDIR\resources\node-runtime\node.exe" +3
    MessageBox MB_OK|MB_ICONSTOP "Procurator runtime missing. Please reinstall using the complete installer." /SD IDOK
    Abort
!macroend
