/**
 * Desktop product surfaces. Kernel treats this value as opaque metadata while
 * capability packages interpret their own injected runtime context.
 *
 * 这是**空间全集**，与 `WorkspaceSpaceKind` 逐字同底。
 */
export type DesktopCapabilityScope = 'system' | 'project' | 'browser'
