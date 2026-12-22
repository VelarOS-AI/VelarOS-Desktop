/** 工作台右侧文件栏的开合状态由当前会话持有。 */
export interface WorkbenchSidePanelControl {
  onChatRailChange?: (element: Nullable<HTMLDivElement>) => void
  open: boolean
  onChange(open: boolean): void
}
