/**
 * Chat page surface — implementation lives in `./useChatPageSurface/`; this file preserves the import path
 * favored by module resolution (`*.ts` before directory `index`).
 *
 * 中文：薄重导出层；具体实现见目录内 `index`，保留此路径以避免解析优先级问题。
 */

export {
  useChatPageSurface,
  type UseChatPageSurfaceResult,
  type UseChatPageChatContextSliceParams,
  type UseChatPageChatContextSliceResult,
  type UseChatPageWorkspaceBrowserSliceParams,
  type UseChatPageWorkspaceBrowserSliceResult,
  type UseChatPageSessionVmSliceParams,
  type UseChatPageSessionVmSliceResult,
} from './useChatPageSurface/index'

export type { UseChatPagePreflightBridgeParams } from './useChatPagePreflightBridge'
export type { UseChatPagePreflightSliceParams, UseChatPagePreflightSliceResult } from './useChatPageSurface/useChatPagePreflightSlice'
export { chatPageWorkspaceRefreshKey } from './useChatPageSurface/chatPageWorkspaceRefreshKey'
