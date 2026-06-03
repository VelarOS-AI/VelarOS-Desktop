import type { AgentSurfaceId } from '@shared/types'
import {
  type ChatComposerCapabilities,
  FullChatComposerCapabilities,
} from '@/features/chat/hooks/useChatPageComposerSurface'

/**
 * 记忆管理台只暴露记忆相关与少量必要的组合器控制。
 *
 * 后端 `memory-manager` profile 已把可用工具收敛到 `memory` 分类；这里同步收口前端「+」菜单，
 * 隐藏团队/编排、工具面、运行档位、自动记忆、计划、插件、技能、测例与附件等聊天页能力。
 * 仅保留思考深度与权限审批两项通用的必要控制。
 */
const MemoryManagerComposerCapabilities: ChatComposerCapabilities = {
  attachFiles: false,
  promptFeatures: false,
  skills: false,
  manualTests: false,
  toolSurface: false,
  runProfile: false,
  teamMode: false,
  orchestrator: false,
  permissions: true,
  thinkingDepth: true,
  autoMemory: false,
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
  if (!agentSurfaceId) {
    return FullChatComposerCapabilities
  }

  return AgentSurfaceComposerCapabilityOverrides[agentSurfaceId] ?? FullChatComposerCapabilities
}
