/**
 * 兼容旧导入路径；具体实现位于聊天页面表面钩子旁边的 `useChatPagePreflightSlice`。
 */

export type { UseChatPagePreflightSliceParams as UseChatPagePreflightBridgeParams } from './useChatPageSurface/useChatPagePreflightSlice'
export { useChatPagePreflightSlice as useChatPagePreflightBridge } from './useChatPageSurface/useChatPagePreflightSlice'
