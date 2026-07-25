import type { ReasoningLevel } from '@velaros-ai/core/types/team'

export interface ChatComposerThinkingPreference {
  thinkingDepth: ReasoningLevel
  showThinkingProcess: boolean
}

/** 把旧版 reasoningLevel=off 迁移为纯展示关闭，同时恢复一个真实的推理深度。 */
export function normalizeChatComposerThinkingPreference(input: {
  thinkingDepth: ReasoningLevel
  showThinkingProcess?: boolean
}): ChatComposerThinkingPreference {
  switch (input.thinkingDepth) {
    case 'off':
      return { thinkingDepth: 'medium', showThinkingProcess: false }
    default:
      return {
        thinkingDepth: input.thinkingDepth,
        showThinkingProcess: input.showThinkingProcess ?? true,
      }
  }
}
