import { createAiSdkModelDriver } from '@velaros-ai/model'
import type { ChatSendRequest, ChatConfig, SystemConfig } from '@velaros/ipc'
import type { AgentModelResolverApi } from '@velaros-ai/model'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import type { ConversationWorkspaceOptions } from '../../domain/types/ConversationTypes'

/** 主聊天每次提交使用的产品配置与模型解析端口。 */
interface ConversationConfigurationOptions {
  /** 读取当次配置快照，使设置更新立即生效。 */
  read(): { chat: ChatConfig; system: SystemConfig }
  /** 选择本次请求指定的供应商与模型。 */
  selectModel: ExecutionChatConfigResolver
  /** 产品共享的供应商解析器；与执行栈独立持有。 */
  modelResolver: Pick<AgentModelResolverApi, 'resolve'>
}
/** 当前聊天的模型、工作区权限配置入口。 */
interface ConversationConfigurationApi {
  /** 按请求和最新设置创建本轮模型驱动。 */
  configure(
    request: ChatSendRequest,
    signal: AbortSignal
  ): Promise<Pick<ConversationWorkspaceOptions, 'model' | 'sandbox' | 'confirmationMode'>>
}

export class ConversationConfiguration implements ConversationConfigurationApi {
  public constructor(private readonly options: ConversationConfigurationOptions) {}

  public async configure(
    request: ChatSendRequest,
    signal: AbortSignal
  ): Promise<Pick<ConversationWorkspaceOptions, 'model' | 'sandbox' | 'confirmationMode'>> {
    signal.throwIfAborted()
    const { chat, system } = this.options.read()
    const selected = this.options.selectModel(chat, system, request)
    // 思考深度是设置里的基线、思考力度是这次输入框选的档；少了深度，直连的供应商不发思考参数，
    // 所选力度和思考摘要都到不了模型。
    const resolved = await this.options.modelResolver.resolve(
      { ...selected, thinkingDepth: system.thinkingDepth, reasoningLevel: request.reasoningLevel },
      system,
      signal
    )
    signal.throwIfAborted()
    const contextTokens = resolved.contextWindow ?? 128_000
    const outputTokens = Math.min(12_000, Math.floor(contextTokens / 4))
    const model = createAiSdkModelDriver({
      id: `${resolved.providerId}/${resolved.model}`,
      model: resolved.provider(resolved.model, {
        ...resolved.modelRequestOptions,
        runtimeContext: {
          ...resolved.modelRequestOptions?.runtimeContext,
          sessionId: request.sessionId,
        },
      }),
      limits: { contextTokens, outputTokens, inputTokens: contextTokens - outputTokens - 4096 },
    })
    return {
      model,
      sandbox: system.advancedRuntime.workspaceSandboxEnabled,
      confirmationMode: system.advancedRuntime.permissionConfirmationMode,
    }
  }
}

/** 创建使用产品模型服务的会话配置器。 */
export function createConversationConfiguration(
  options: ConversationConfigurationOptions
): ConversationConfigurationApi {
  return new ConversationConfiguration(options)
}
