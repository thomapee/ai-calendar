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

; Closes everything that runs from the install folder: the app, and the AI's Python and PowerShell
; container. electron-builder's own check counts with (Get-CimInstance ...).Count, which is empty
; in Windows PowerShell 5.1 when a single process is left, so it went on while a file was in use and
; the update failed with the app closed. An app that is closing by itself gets 8 seconds.
!macro customCheckAppRunning
  ; The folder comes in through the environment, so a ' in its path cannot break the command.
  System::Call 'Kernel32::SetEnvironmentVariable(t "AIC_DIR", t "$INSTDIR\")'
  !define AIC_FIND "$$ErrorActionPreference='Stop'; function f{Get-CimInstance Win32_Process|?{$$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:AIC_DIR,'OrdinalIgnoreCase') -and $$_.Name -notlike 'Uninstall*'}|%{Get-Process -Id $$_.ProcessId -EA 0}};"
  ${ifNot} ${isUpdated}
  ${andIfNot} ${Silent}
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${AIC_FIND} if(@(f).Count){exit 9}"`
    Pop $0
    ${if} $0 == 9
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK +2
      Quit
    ${endIf}
  ${endIf}
  nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${AIC_FIND} f|%{[void]$$_.CloseMainWindow()}; $$e=(Get-Date).AddSeconds(8); while(@(f).Count -and (Get-Date) -lt $$e){Start-Sleep -m 200}; $$e=(Get-Date).AddSeconds(10); while(@(f).Count -and (Get-Date) -lt $$e){f|Stop-Process -Force -EA 0; Start-Sleep -m 200}; if(@(f).Count){exit 9}; exit 0"`
  Pop $0
  ${if} $0 != 0
    ; PowerShell is blocked, or could not end one of them.
    nsExec::Exec `"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}"`
    Pop $0
    Sleep 1000
  ${endIf}
  !undef AIC_FIND
!macroend

; An old version that could not be removed whole is written over: stopping here, as electron-builder
; does, would leave the student with the app closed and nothing installed.
!macro customUnInstallCheck
  ClearErrors
!macroend
