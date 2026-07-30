/**
 * Desktop product surfaces. Kernel treats this value as opaque metadata while
 * capability packages interpret their own injected runtime context.
 *
 * 这是**空间全集**（与 `WorkspaceSpaceKind` 逐字同底），不是「用户当前能新建哪些空间」：
 * 受启用门控的空间（`engine`）照样是合法的持久化与 IPC 取值，门关上不会把存量会话打成非法值。
 */
export type DesktopCapabilityScope = 'system' | 'project' | 'browser' | 'game' | 'engine'
