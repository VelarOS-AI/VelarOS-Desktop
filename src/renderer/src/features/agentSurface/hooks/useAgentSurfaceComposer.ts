import {
  useChatPageComposerSurface,
  type UseChatPageComposerSurfaceParams,
  type UseChatPageComposerSurfaceReturn,
} from '@/features/chat/hooks/useChatPageComposerSurface'

export type UseAgentSurfaceComposerParams = UseChatPageComposerSurfaceParams
export type UseAgentSurfaceComposerReturn = UseChatPageComposerSurfaceReturn

// @arch-guard:suspend velaros/code-style/forbid-trivial-function-wrapper 理由：agent surface 对外适配边界，禁止业务模块直接耦合 chat 页内部 hook。
export function useAgentSurfaceComposer(
  params: UseAgentSurfaceComposerParams
): UseAgentSurfaceComposerReturn {
  return useChatPageComposerSurface(params)
}
