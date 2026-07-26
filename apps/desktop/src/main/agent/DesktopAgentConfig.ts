import type { AgentRunnerConfig } from '@velaros-ai/agent-runtime'
import type { BrowserActionPolicyConfig } from '@velaros-ai/browser-core'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { ModelSelection, ReasoningLevel, ThinkingDepth } from '@velaros-ai/model-runtime'

import type { ChatConfig } from '@velaros/ipc'

/** Desktop 能力包可附加的单次执行配置；Kernel 只读取 AgentRunnerConfig 部分。 */
interface DesktopAgentRunnerConfig extends AgentRunnerConfig {
  browserActionPolicy?: LooseOptional<BrowserActionPolicyConfig>
  browserSessionId?: LooseOptional<string>
}

function createDesktopAgentModelSelection(
  chatConfig: ChatConfig,
  options: {
    reasoningLevel?: LooseOptional<ReasoningLevel>
    thinkingDepth?: LooseOptional<ThinkingDepth>
  } = {}
): ModelSelection {
  return {
    provider: chatConfig.provider,
    model: chatConfig.model,
    apiKey: chatConfig.apiKey,
    baseURL: chatConfig.baseURL,
    reasoningLevel: options.reasoningLevel,
    thinkingDepth: options.thinkingDepth,
  }
}

function hasDesktopAgentModelSelection(config: AgentRunnerConfig): boolean {
  const selection = asRecord(config.modelSelection)
  return (
    typeof selection?.provider === 'string' &&
    selection.provider.trim().length > 0 &&
    typeof selection.model === 'string' &&
    selection.model.trim().length > 0
  )
}

export { createDesktopAgentModelSelection, hasDesktopAgentModelSelection }
export type { DesktopAgentRunnerConfig }
