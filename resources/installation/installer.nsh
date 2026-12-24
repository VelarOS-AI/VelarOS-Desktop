!include MUI2.nsh
!include LogicLib.nsh
!include nsDialogs.nsh
!include FileFunc.nsh

Var DesktopStatus
Var DesktopOutput

!ifndef BUILD_UNINSTALLER
; 数据随安装目录保存，安装到当前用户可写的位置。
!macro customInit
  StrCpy $hasPerMachineInstallation 0
  ${If} $installMode != "CurrentUser"
    !insertmacro setInstallModePerUser
  ${EndIf}
!macroend

!macro customInstallMode
  StrCpy $isForceCurrentInstall 1
!macroend

!macro customInstall
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\windows-maintenance.ps1" configure "$INSTDIR"'
  Pop $DesktopStatus
  Pop $DesktopOutput
  ${If} $DesktopStatus != 0
    DetailPrint "$DesktopOutput"
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "$(DesktopDataInvalid)$\r$\n$DesktopOutput"
    ${EndIf}
    SetErrorLevel 1
    Abort
  ${EndIf}
!macroend
!else
Var DesktopDeleteData
Var DesktopCheckbox

!macro customUnInit
  StrCpy $DesktopDeleteData 0
  ${IfNot} ${isUpdated}
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/DELETE_DATA" $1
    ${IfNot} ${Errors}
      StrCpy $DesktopDeleteData 1
    ${EndIf}
  ${EndIf}
  ClearErrors
!macroend

!macro customUnWelcomePage
  UninstPage custom un.DesktopDataPage un.DesktopDataLeave
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
  ${AndIf} $DesktopDeleteData == 1
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\windows-maintenance.ps1" remove "$INSTDIR"'
    Pop $DesktopStatus
    Pop $DesktopOutput
    ${If} $DesktopStatus != 0
      DetailPrint "$DesktopOutput"
      ${IfNot} ${Silent}
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(DesktopRemoveFailed)"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customRemoveFiles
  Call un.DesktopRemoveProgram
!macroend
!endif

; electron-builder 在页面与语言初始化后调用，保证 MUI 界面变量和语言常量已定义。
!macro customHeader
!ifndef BUILD_UNINSTALLER
LangString DesktopDataInvalid ${LANG_ENGLISH} "Choose a writable installation folder that can contain VelarOS data."
LangString DesktopDataInvalid ${LANG_SIMPCHINESE} "请选择可写、可存放 VelarOS 数据的安装目录。"
!else
LangString DesktopRemoveTitle ${LANG_ENGLISH} "Uninstall options"
LangString DesktopRemoveTitle ${LANG_SIMPCHINESE} "卸载与数据"
LangString DesktopRemoveNote ${LANG_ENGLISH} "Your data is kept by default. Reinstall in the same folder to use it again."
LangString DesktopRemoveNote ${LANG_SIMPCHINESE} "默认保留数据，重新安装到同一目录即可继续使用。"
LangString DesktopRemoveData ${LANG_ENGLISH} "Also delete the chats, members, memories and settings in this installation"
LangString DesktopRemoveData ${LANG_SIMPCHINESE} "同时删除此安装目录中的聊天记录、成员、记忆和设置"
LangString DesktopRemoveFailed ${LANG_ENGLISH} "Some data could not be removed. The program will still be uninstalled."
LangString DesktopRemoveFailed ${LANG_SIMPCHINESE} "部分数据未能删除，软件仍会继续卸载。"
LangString DesktopProgramRemoveFailed ${LANG_ENGLISH} "Could not remove VelarOS program files."
LangString DesktopProgramRemoveFailed ${LANG_SIMPCHINESE} "无法移除 VelarOS 程序文件。"

Function un.DesktopDataPage
  !insertmacro MUI_HEADER_TEXT "$(DesktopRemoveTitle)" "$(DesktopRemoveNote)"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 28u "$(DesktopRemoveNote)"
  Pop $0
  ${NSD_CreateCheckbox} 0 35u 100% 28u "$(DesktopRemoveData)"
  Pop $DesktopCheckbox
  ${NSD_CreateLabel} 0 75u 100% 40u "$INSTDIR\data"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function un.DesktopDataLeave
  ${NSD_GetState} $DesktopCheckbox $DesktopDeleteData
FunctionEnd

Function un.DesktopRemoveProgram
  ; 先在同卷移走程序文件，失败时放回已移动的文件。始终跳过 data。
  SetOutPath $TEMP
  ClearErrors
  GetTempFileName $0 "$INSTDIR"
  IfErrors failed
  Delete "$0"
  CreateDirectory "$0"
  IfErrors failed
  ${GetFileName} "$0" $1
  FindFirst $2 $3 "$INSTDIR\*"
  moveNext:
    StrCmp $3 "" moved
    StrCmp $3 "." skip
    StrCmp $3 ".." skip
    StrCmp $3 "data" skip
    StrCmp $3 "$1" skip
    ClearErrors
    Rename "$INSTDIR\$3" "$0\$3"
    IfErrors restore
  skip:
    FindNext $2 $3
    Goto moveNext
  moved:
    FindClose $2
    RMDir /r "$0"
    RMDir "$INSTDIR"
    Return
  restore:
    FindClose $2
    DetailPrint "$INSTDIR\$3"
    FindFirst $2 $3 "$0\*"
  restoreNext:
    StrCmp $3 "" restored
    StrCmp $3 "." restoreSkip
    StrCmp $3 ".." restoreSkip
    Rename "$0\$3" "$INSTDIR\$3"
  restoreSkip:
    FindNext $2 $3
    Goto restoreNext
  restored:
    FindClose $2
    RMDir "$0"
  failed:
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "$(DesktopProgramRemoveFailed)"
    ${EndIf}
    SetErrorLevel 1
    Abort
FunctionEnd
!endif
!macroend
