!include MUI2.nsh
!include LogicLib.nsh
!include nsDialogs.nsh
!include FileFunc.nsh

Var DesktopDataRoot
Var DesktopDefaultRoot
Var DesktopDialog
!ifdef BUILD_UNINSTALLER
Var DesktopDeleteData
Var DesktopCheckbox
!else
Var DesktopPathInput
Var DesktopBrowse
Var DesktopChosenFolder
!endif
Var DesktopStatus
Var DesktopOutput
Var DesktopParameters
Var DesktopFile

!ifndef BUILD_UNINSTALLER
!macro customInit
  ExpandEnvStrings $DesktopDefaultRoot "%APPDATA%\VelarOS Desktop"
  StrCpy $DesktopDataRoot $DesktopDefaultRoot
  ClearErrors
  FileOpen $DesktopFile "$DesktopDefaultRoot\data-root.path" r
  ${IfNot} ${Errors}
    FileReadUTF16LE $DesktopFile $DesktopDataRoot
    FileClose $DesktopFile
  ${EndIf}
  ${GetParameters} $DesktopParameters
  ClearErrors
  ${GetOptions} $DesktopParameters "/DATA_DIR=" $DesktopChosenFolder
  ${IfNot} ${Errors}
    StrCpy $DesktopDataRoot $DesktopChosenFolder
  ${EndIf}
  ClearErrors
!macroend

!macro customPageAfterChangeDir
  Page custom DesktopDataPage DesktopDataLeave
!macroend

!macro customInstall
  nsExec::ExecToStack '"$INSTDIR\resources\app.asar.unpacked\node_modules\node-win-x64\bin\node.exe" "$INSTDIR\resources\manage-data.cjs" configure "$INSTDIR" "$DesktopDataRoot"'
  Pop $DesktopStatus
  Pop $DesktopOutput
  ${If} $DesktopStatus != 0
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "$(DesktopDataInvalid)$\r$\n$DesktopOutput"
    ${EndIf}
    SetErrorLevel 1
    Abort
  ${EndIf}
!macroend
!else
!macro customUnInit
  StrCpy $DesktopDeleteData 0
  ExpandEnvStrings $DesktopDefaultRoot "%APPDATA%\VelarOS Desktop"
  StrCpy $DesktopDataRoot $DesktopDefaultRoot
  ClearErrors
  FileOpen $DesktopFile "$DesktopDefaultRoot\data-root.path" r
  ${IfNot} ${Errors}
    FileReadUTF16LE $DesktopFile $DesktopDataRoot
    FileClose $DesktopFile
  ${EndIf}
  ${IfNot} ${isUpdated}
    ${GetParameters} $DesktopParameters
    ClearErrors
    ${GetOptions} $DesktopParameters "/DELETE_DATA" $DesktopOutput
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
    nsExec::ExecToStack '"$INSTDIR\resources\app.asar.unpacked\node_modules\node-win-x64\bin\node.exe" "$INSTDIR\resources\manage-data.cjs" remove'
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
!endif

; electron-builder 在页面与语言初始化后调用，保证 MUI 界面变量和语言常量已定义。
!macro customHeader
LangString DesktopDataTitle ${LANG_ENGLISH} "Data storage"
LangString DesktopDataTitle ${LANG_SIMPCHINESE} "数据存储位置"
LangString DesktopDataDescription ${LANG_ENGLISH} "Choose where to keep chats, members, memories and settings."
LangString DesktopDataDescription ${LANG_SIMPCHINESE} "选择聊天记录、成员、记忆和设置的存储目录。"
LangString DesktopDataNote ${LANG_ENGLISH} "Use a dedicated empty folder. Changing this location starts a separate data directory; existing data is not moved or deleted."
LangString DesktopDataNote ${LANG_SIMPCHINESE} "请选择专用空文件夹。更换位置后使用独立数据目录，原数据不会自动移动或删除。"
LangString DesktopBrowseText ${LANG_ENGLISH} "Browse..."
LangString DesktopBrowseText ${LANG_SIMPCHINESE} "浏览..."
LangString DesktopDataInvalid ${LANG_ENGLISH} "Choose a writable, dedicated data folder outside the program installation directory."
LangString DesktopDataInvalid ${LANG_SIMPCHINESE} "请选择可写的专用数据目录，不要选择磁盘根目录或程序安装目录。"
LangString DesktopRemoveTitle ${LANG_ENGLISH} "Uninstall options"
LangString DesktopRemoveTitle ${LANG_SIMPCHINESE} "卸载与数据"
LangString DesktopRemoveNote ${LANG_ENGLISH} "By default only the program is removed. Your data will be available after reinstalling."
LangString DesktopRemoveNote ${LANG_SIMPCHINESE} "默认只删除软件，保留数据，重新安装后可以继续使用。"
LangString DesktopRemoveData ${LANG_ENGLISH} "Also delete this user's Desktop chats, members, memories and settings"
LangString DesktopRemoveData ${LANG_SIMPCHINESE} "同时删除本用户 Desktop 的聊天记录、成员、记忆和设置"
LangString DesktopRemoveFailed ${LANG_ENGLISH} "Some data could not be removed. The program will still be uninstalled."
LangString DesktopRemoveFailed ${LANG_SIMPCHINESE} "部分数据未能删除，软件仍会继续卸载。"

!ifndef BUILD_UNINSTALLER
Function DesktopDataPage
  ${If} ${isUpdated}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(DesktopDataTitle)" "$(DesktopDataDescription)"
  nsDialogs::Create 1018
  Pop $DesktopDialog
  ${NSD_CreateLabel} 0 0 100% 28u "$(DesktopDataDescription)"
  Pop $DesktopOutput
  ${NSD_CreateDirRequest} 0 32u 80% 13u "$DesktopDataRoot"
  Pop $DesktopPathInput
  ${NSD_CreateBrowseButton} 82% 32u 18% 13u "$(DesktopBrowseText)"
  Pop $DesktopBrowse
  ${NSD_OnClick} $DesktopBrowse DesktopBrowseClick
  ${NSD_CreateLabel} 0 60u 100% 55u "$(DesktopDataNote)"
  Pop $DesktopOutput
  nsDialogs::Show
FunctionEnd

Function DesktopBrowseClick
  Pop $DesktopOutput
  nsDialogs::SelectFolderDialog "$(DesktopDataTitle)" "$DesktopDataRoot"
  Pop $DesktopChosenFolder
  ${If} $DesktopChosenFolder != error
    ${NSD_SetText} $DesktopPathInput $DesktopChosenFolder
  ${EndIf}
FunctionEnd

Function DesktopDataLeave
  ${NSD_GetText} $DesktopPathInput $DesktopDataRoot
  ${GetRoot} "$DesktopDataRoot" $DesktopChosenFolder
  ${If} $DesktopChosenFolder == ""
  ${OrIf} $DesktopChosenFolder == $DesktopDataRoot
  ${OrIf} $DesktopDataRoot == $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "$(DesktopDataInvalid)"
    Abort
  ${EndIf}
  CreateDirectory "$DesktopDataRoot"
  ClearErrors
  FileOpen $DesktopFile "$DesktopDataRoot\.velaros-install-write-check" w
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "$(DesktopDataInvalid)"
    Abort
  ${EndIf}
  FileClose $DesktopFile
  Delete "$DesktopDataRoot\.velaros-install-write-check"
FunctionEnd

!else
Function un.DesktopDataPage
  !insertmacro MUI_HEADER_TEXT "$(DesktopRemoveTitle)" "$(DesktopRemoveNote)"
  nsDialogs::Create 1018
  Pop $DesktopDialog
  ${NSD_CreateLabel} 0 0 100% 28u "$(DesktopRemoveNote)"
  Pop $DesktopOutput
  ${NSD_CreateCheckbox} 0 35u 100% 28u "$(DesktopRemoveData)"
  Pop $DesktopCheckbox
  ${NSD_CreateLabel} 0 75u 100% 40u "$DesktopDataRoot"
  Pop $DesktopOutput
  nsDialogs::Show
FunctionEnd

Function un.DesktopDataLeave
  ${NSD_GetState} $DesktopCheckbox $DesktopDeleteData
FunctionEnd

!endif
!macroend
