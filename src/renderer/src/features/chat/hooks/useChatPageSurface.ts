/**
 * 聊天页面表面兼容出口；具体实现位于 `./useChatPageSurface/`。
 * 保留此文件是为了稳定模块解析优先命中的导入路径。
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
  useChatPageWorkspaceBrowserSlice,
  type UseChatPageWorkspaceBrowserSliceParams,
  type UseChatPageWorkspaceBrowserSliceResult,
} from './useChatPageSurface/index'
export type {
  UseChatPagePreflightSliceParams,
  UseChatPagePreflightSliceResult,
} from './useChatPageSurface/useChatPagePreflightSlice'
