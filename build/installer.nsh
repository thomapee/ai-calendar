; electron-builder keeps a copy of the installer here and the uninstaller leaves it behind.
!macro customUnInstall
  RMDir /r "$LOCALAPPDATA\ai-calendar-updater"
!macroend
