/** 工作台右侧同一时间显示一个面板。 */
type WorkbenchSidePanel = 'files' | 'workers'

export interface WorkbenchSidePanelControl {
  active: Nullable<WorkbenchSidePanel>
  onChange(panel: Nullable<WorkbenchSidePanel>): void
}
