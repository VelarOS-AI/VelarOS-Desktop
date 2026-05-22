/**
 * 给 `useSessionWorkspace` 的纯刷新键；会话工作区布局或对话代际变化时触发 overview 重载。
 */

export function agentSurfaceWorkspaceRefreshKey(
  sessionWorkspaceVersion: number,
  conversationVersion: number
): number {
  return sessionWorkspaceVersion + conversationVersion
}
