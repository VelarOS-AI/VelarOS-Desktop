import {
  useChatPageWorkspaceBrowserSlice,
  type UseChatPageWorkspaceBrowserSliceParams,
  type UseChatPageWorkspaceBrowserSliceResult,
} from '@/features/chat/hooks/useChatPageSurface'

export type UseAgentSurfaceWorkspaceBrowserParams = UseChatPageWorkspaceBrowserSliceParams
export type UseAgentSurfaceWorkspaceBrowserResult = UseChatPageWorkspaceBrowserSliceResult

// @arch-guard:suspend velaros/code-style/forbid-trivial-function-wrapper 理由：agent surface 对外适配边界，禁止业务模块直接耦合聊天页内部工作区 hook。
export function useAgentSurfaceWorkspaceBrowser(
  params: UseAgentSurfaceWorkspaceBrowserParams
): UseAgentSurfaceWorkspaceBrowserResult {
  return useChatPageWorkspaceBrowserSlice(params)
}
