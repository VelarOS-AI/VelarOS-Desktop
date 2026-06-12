import type { AgentSurfaceId } from '@velaros/core/types'

import {
  type ChatComposerCapabilities,
  FullChatComposerCapabilities,
} from '@/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl'

/**
 * 记忆管理台只暴露记忆相关与少量必要的组合器控制。
 *
 * 后端 `memory-manager` profile 已把可用工具收敛到 `memory` 分类；这里同步收口前端「+」菜单，
 * 隐藏编排、运行档位、自动记忆、计划、插件、技能、测例与附件等聊天页能力；
 * 权限确认由后端风险分级统一处理，不再作为 Composer 会话模式暴露。
 */
const MemoryManagerComposerCapabilities: ChatComposerCapabilities = {
  attachFiles: false,
  promptFeatures: false,
  skills: false,
  manualTests: false,
  goalMode: false,
  orchestrator: false,
}

const AgentSurfaceComposerCapabilityOverrides: Partial<
  Record<AgentSurfaceId, ChatComposerCapabilities>
> = {
  'memory-manager': MemoryManagerComposerCapabilities,
}

/** 按 agent surface 解析组合器「+」菜单能力；未覆盖的场景默认拥有全部能力。 */
export function resolveAgentSurfaceComposerCapabilities(
  agentSurfaceId: LooseOptional<AgentSurfaceId>
): ChatComposerCapabilities {
  const base = !agentSurfaceId
    ? FullChatComposerCapabilities
    : {
        ...FullChatComposerCapabilities,
        ...(AgentSurfaceComposerCapabilityOverrides[agentSurfaceId] ?? {}),
      }

  return base
}
