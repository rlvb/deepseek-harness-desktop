; Check the exact app process before launching the quit handoff. This preserves
; the #469 fix: unrelated helpers under $INSTDIR must never block an upgrade.
Var pid

!macro customCheckAppRunning
  ; The enterprise installer must never overwrite a public or legacy shared installation.
  IfFileExists "$INSTDIR\DSH Desktop.exe" enterprise_install_conflict 0
  IfFileExists "$INSTDIR\DSH Desktop Beta.exe" enterprise_install_conflict 0
  IfFileExists "$INSTDIR\DSH NEXT.exe" enterprise_install_conflict 0
  Goto enterprise_install_separate
  enterprise_install_conflict:
    MessageBox MB_OK|MB_ICONSTOP "8HCDSH requires a separate installation directory. Choose a directory without DSH Desktop, Beta or Next."
    Quit
  enterprise_install_separate:
  ${if} ${isUpdated}
  ${andIfNot} ${Silent}
    ; Ensure the installer progress window is visible and focused even when an
    ; older updater (<= 2.0.18-next) spawned the installer with windowsHide: true.
    ShowWindow $HWNDPARENT ${SW_SHOW}
    BringToFront
  ${endIf}
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
  ${if} $R0 != 0
    Goto dsh_installer_app_stopped
  ${endIf}

  IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 dsh_installer_scoped_fallback
    ; Newer versions receive this through Electron's single-instance channel.
    ; 2.0.2 ignores it, so the scoped builder fallback remains necessary for
    ; the first upgrade to a version that supports orderly shutdown.
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --dsh-installer-quit'
    StrCpy $R1 0

  dsh_installer_wait_for_exit:
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
    ${if} $R0 != 0
      Goto dsh_installer_app_stopped
    ${endIf}
    IntOp $R1 $R1 + 1
    ; Slow disks, antivirus hooks, and a large physical runtime can keep the
    ; process alive after Cordis disposal begins. Give the orderly handoff a
    ; full 30 seconds before escalating to the scoped forced-close path.
    ${if} $R1 < 60
      Sleep 500
      Goto dsh_installer_wait_for_exit
    ${endIf}

  dsh_installer_scoped_fallback:
    ; The patched builder macros match DSH Desktop.exe, not every executable
    ; below $INSTDIR. They handle pre-handoff releases and stubborn processes.
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK dsh_installer_stop_app
    Quit

  dsh_installer_stop_app:
    DetailPrint "$(appClosing)"
    ; KILL_PROCESS's tasklist fallback excludes $pid. The installer never has
    ; the application executable name, so zero is a safe sentinel here.
    StrCpy $pid 0
    !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 0
    Sleep 500
    StrCpy $R1 0

  dsh_installer_wait_for_fallback:
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
    ${if} $R0 != 0
      Goto dsh_installer_app_stopped
    ${endIf}
    IntOp $R1 $R1 + 1
    ${if} $R1 > 1
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY dsh_installer_wait_for_fallback
      Quit
    ${endIf}
    Sleep 1000
    !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 1
    Sleep 500
    Goto dsh_installer_wait_for_fallback

  dsh_installer_app_stopped:
!macroend

; Override /S when an older updater (<= 2.0.18-next) launches an in-app update
; with ['/S', '--updated', '--force-run'], so the new installer still displays
; the visible extraction progress window.
!macro customInit
  !ifndef BUILD_UNINSTALLER
    ${if} ${isUpdated}
    ${andIf} ${isForceRun}
      SetSilent normal
    ${endIf}
  !endif
!macroend

; Skip the install-mode wizard page during in-app updates while preserving
; the existing per-machine or per-user installation scope, so the installer
; opens directly to the visible extraction progress window.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    ${if} ${isUpdated}
      ${if} $hasPerMachineInstallation == "1"
      ${andIf} $hasPerUserInstallation == "0"
        StrCpy $isForceMachineInstall "1"
      ${else}
        StrCpy $isForceCurrentInstall "1"
      ${endIf}
    ${endIf}
  !endif
!macroend

LangString legacyImportPrompt 2052 "检测到旧版 DSH 数据。是否将配置、凭据和会话复制到 8HCDSH 专版？旧版数据会保留。请先关闭旧版 DSH。"
LangString legacyImportPrompt 1033 "Copy your old DSH settings, credentials and sessions to 8HCDSH? The original data will be kept. Close the old DSH app first."
LangString legacyImportRunning 2052 "旧版 DSH 仍在运行，已跳过导入。"
LangString legacyImportRunning 1033 "The old DSH app is still running. Import was skipped."
LangString legacyImportFailed 2052 "旧数据未能导入。专版安装可以继续，关闭旧版后也可手动导入。"
LangString legacyImportFailed 1033 "Old DSH data could not be imported. Installation can continue. You can import it manually after closing the old app."

!macro customInstall
  ; Electron's Windows sandbox must be able to read the installed executable
  ; and resources, including when the parent has AppContainer-specific ACEs.
  ; Grant read/execute on this installation only, inherited by its contents.
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR" /grant "*S-1-15-2-1:(OI)(CI)(RX)"'
  Pop $R0
  ${if} $R0 != "0"
    MessageBox MB_OK|MB_ICONSTOP "8HCDSH could not set the Windows sandbox permissions for $INSTDIR (icacls: $R0)." /SD IDOK
    SetErrorLevel 2
    Quit
  ${endIf}

  ; Use the current user's Home. All-users and silent installs do not import personal data.
  ${if} $installMode == "CurrentUser"
  ${andIfNot} ${Silent}
  ${andIfNot} ${isUpdated}
    StrCpy $R2 "$INSTDIR\resources\runtime\x64\primary-runtime\dependencies\node\bin\node.exe"
    StrCpy $R3 "$INSTDIR\resources\app\lib\installer-legacy-import.js"
    nsExec::Exec '"$R2" "$R3" --check'
    Pop $R0
    ${if} $R0 == "0"
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(legacyImportPrompt)" IDNO legacy_import_done
      !insertmacro FIND_PROCESS "DSH Desktop.exe" $R0
      ${if} $R0 == 0
        MessageBox MB_OK|MB_ICONINFORMATION "$(legacyImportRunning)"
      ${elseIf} $R0 == "1"
        nsExec::Exec '"$R2" "$R3" --copy'
        Pop $R0
        ${if} $R0 != "0"
          MessageBox MB_OK|MB_ICONEXCLAMATION "$(legacyImportFailed)"
        ${endIf}
      ${else}
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(legacyImportFailed)"
      ${endIf}
    ${elseIf} $R0 != "2"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(legacyImportFailed)"
    ${endIf}
  ${endIf}
  legacy_import_done:

  ; Relaunch a visible in-app update without stopping on the Finish page.
  ${if} ${isUpdated}
  ${andIf} ${isForceRun}
  ${andIfNot} ${Silent}
    HideWindow
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
    !insertmacro quitSuccess
  ${endIf}
!macroend
