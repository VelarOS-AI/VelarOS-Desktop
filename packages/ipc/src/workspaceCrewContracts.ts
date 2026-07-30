/**
 * 浏览器画中画观察窗的实时取帧契约。
 *
 * Workspace Crew 编排子系统已退役；只剩这一条 request 仍在服务
 * `BrowserPreviewWindowPage` 的取帧流，`Crew` 前缀是遗留命名。
 */

export interface ChatWorkspaceCrewBrowserPreviewRequest {
  sessionId: string
  instanceId: string
  maxWidth?: number
  quality?: number
}
