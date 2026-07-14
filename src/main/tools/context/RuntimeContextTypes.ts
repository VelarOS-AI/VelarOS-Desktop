import type { ChatProviderId } from '@velaros/core/types'

/** 本次 Agent 执行使用的模型运行时快照。 */
export interface ToolRuntimeApi {
  /** 当前聊天/worker provider。 */
  provider: ChatProviderId
  /** 当前模型名。 */
  model: string
  /** 当前模型 API key；不等同于第三方工具 API key。 */
  apiKey: string
  /** 当前模型 base URL。 */
  baseURL: string
}
