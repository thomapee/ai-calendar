; Uninstalling removes the student's data: %APPDATA%\AI日曆 is deleted, and the default 工作資料夾
; (文件\AI日曆) goes to the Recycle Bin. An update runs the old uninstaller too, so it keeps both.
!macro customUnInstall
  ; electron-builder keeps a copy of the installer here and the uninstaller leaves it behind.
  RMDir /r "$LOCALAPPDATA\ai-calendar-updater"
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    RMDir /r "$APPDATA\AI日曆"
    ${If} ${FileExists} "$DOCUMENTS\AI日曆\*.*"
      ; The folder comes in through the environment, so a ' in its path cannot break the command.
      System::Call 'Kernel32::SetEnvironmentVariable(t "AIC_DIR", t "$DOCUMENTS\AI日曆")'
      nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($$env:AIC_DIR, 'OnlyErrorDialogs', 'SendToRecycleBin')"`
      Pop $0
    ${EndIf}
  ${endIf}
!macroend
