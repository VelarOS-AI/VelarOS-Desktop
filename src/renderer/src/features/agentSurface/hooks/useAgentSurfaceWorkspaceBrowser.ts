import {
  useChatPageWorkspaceBrowserSlice,
  type UseChatPageWorkspaceBrowserSliceParams,
  type UseChatPageWorkspaceBrowserSliceResult,
} from '@/features/chat/hooks/useChatPageSurface/index'

type UseAgentSurfaceWorkspaceBrowserParams = UseChatPageWorkspaceBrowserSliceParams
type UseAgentSurfaceWorkspaceBrowserResult = UseChatPageWorkspaceBrowserSliceResult

// @arch-guard:suspend code-style/forbid-trivial-function-wrapper 理由：agent surface 对外适配边界，禁止业务模块直接耦合聊天页内部工作区 hook。
export function useAgentSurfaceWorkspaceBrowser(
  params: UseAgentSurfaceWorkspaceBrowserParams
): UseAgentSurfaceWorkspaceBrowserResult {
  return useChatPageWorkspaceBrowserSlice(params)
}
