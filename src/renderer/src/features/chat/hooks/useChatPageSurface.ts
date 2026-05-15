/**
 * Chat page surface — implementation lives in `./useChatPageSurface/`; this file preserves the import path
 * favored by module resolution (`*.ts` before directory `index`).
 *
 * 中文：薄重导出层；具体实现见目录内 `index`，保留此路径以避免解析优先级问题。
 */

export type { UseChatPagePreflightBridgeParams } from './useChatPagePreflightBridge'
export { chatPageWorkspaceRefreshKey } from './useChatPageSurface/chatPageWorkspaceRefreshKey'
export {
  type UseChatPageChatContextSliceParams,
  type UseChatPageChatContextSliceResult,
  type UseChatPageSessionVmSliceParams,
  type UseChatPageSessionVmSliceResult,
  useChatPageSurface,
  type UseChatPageSurfaceResult,
  type UseChatPageWorkspaceBrowserSliceParams,
  type UseChatPageWorkspaceBrowserSliceResult,
} from './useChatPageSurface/index'
export type { UseChatPagePreflightSliceParams, UseChatPagePreflightSliceResult } from './useChatPageSurface/useChatPagePreflightSlice'
