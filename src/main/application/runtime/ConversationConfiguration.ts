import { createHash } from 'node:crypto'

import type { ChatConfig, ChatSendRequest, SystemConfig } from '@velaros/ipc'

import type { AgentModelResolverApi, ResolvedAgentModelRuntime } from '@velaros-ai/velaros/model'

import { isDesktopAuxiliaryModelConfigured } from '@shared/DesktopModelCatalog'
import { userFacingError } from '@shared/UserFacingError'

import { ConversationContextCapacity } from '@velaros-ai/host-runtime/ConversationContextCapacity'
import {
  type ExecutionChatConfigResolver,
  resolveExecutionModelRuntime,
} from '../../domain/rules/ModelExecutionChatConfig'
import type { ConversationRunConfiguration } from '../../domain/types/ConversationTypes'

import { resolveAuxiliaryModelRuntime } from './AuxiliaryModelRuntime'
import { ConversationModelPool } from '@velaros-ai/host-runtime/ConversationModelDriver'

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
  configure(request: ChatSendRequest, signal: AbortSignal): Promise<ConversationRunConfiguration>
}

export class ConversationConfiguration implements ConversationConfigurationApi {
  private readonly capacities = new Map<string, ConversationContextCapacity>()
  private readonly pool = new ConversationModelPool()
  private static readonly CapacityCacheEntries = 128

  public constructor(private readonly options: ConversationConfigurationOptions) {}

  public async configure(
    request: ChatSendRequest,
    signal: AbortSignal
  ): Promise<ConversationRunConfiguration> {
    signal.throwIfAborted()
    const { chat, system } = this.options.read()
    const { permissionConfirmationMode, toolProtocol } = system.advancedRuntime
    const selected = this.options.selectModel(chat, system, request)
    const resolved = await resolveExecutionModelRuntime(
      this.options.modelResolver,
      { ...selected, reasoningLevel: request.reasoningLevel },
      system,
      signal
    )
    signal.throwIfAborted()
    if (resolved.mediaGenerator)
      return {
        provider: resolved.providerId,
        modelId: resolved.model,
        mediaGenerator: resolved.mediaGenerator,
      }
    // 只在同一会话、同一路由配置下复用超限反馈；切换端点、凭据或模型元数据后重新解析。
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          request.sessionId,
          selected,
          request.reasoningLevel,
          system.providerRuntimeConfigs,
          resolved.providerId,
          resolved.model,
          resolved.providerModel,
          resolved.contextWindow,
          resolved.modelRequestOptions,
        ])
      )
      .digest('hex')
    const capacity =
      this.capacities.get(key) ?? new ConversationContextCapacity(resolved.contextWindow)
    this.capacities.delete(key)
    this.capacities.set(key, capacity)
    if (this.capacities.size > ConversationConfiguration.CapacityCacheEntries)
      this.capacities.delete(this.capacities.keys().next().value!)
    const assistant = system.auxiliaryModel
    const permissionKey = (current: SystemConfig) =>
      createHash('sha256')
        .update(
          JSON.stringify([
            current.auxiliaryModel.enabled,
            current.auxiliaryModel.provider,
            current.auxiliaryModel.model,
            current.memory.userProvider,
            current.memory.provider,
            current.providerRuntimeConfigs,
            current.openRouter,
          ])
        )
        .digest('hex')
    const stamp = permissionKey(system)
    const authorized = () => permissionKey(this.options.read().system) === stamp
    const depth = assistant.reasoningLevel === 'auto' ? undefined : assistant.reasoningLevel
    const reserve = { low: 1024, medium: 3072, high: 6144, xhigh: 12288, max: 20480 }
    const maintenance = (target: ResolvedAgentModelRuntime, purpose?: 'decision') => {
      const helper = depth
        ? {
            ...target,
            modelRequestOptions: {
              ...target.modelRequestOptions,
              auxiliaryReasoningLevel: depth,
            },
          }
        : target
      return this.pool.bind(
        helper,
        request.sessionId,
        Object.assign(new ConversationContextCapacity(target.contextWindow), {
          reasoningReserveTokens: depth ? reserve[depth] : 0,
        }),
        purpose ?? 'auxiliary'
      )
    }
    // 本次提交复用已解析的配置，取消或解析失败不留缓存。驱动与容量仍按每次用途创建。
    let auxiliaryRuntime: ResolvedAgentModelRuntime | undefined
    const assistantModel = !assistant.enabled
      ? false
      : async (backgroundSignal: AbortSignal, purpose?: 'decision') => {
          backgroundSignal.throwIfAborted()
          const target =
            auxiliaryRuntime ??
            (isDesktopAuxiliaryModelConfigured(assistant) &&
            (assistant.provider !== selected.provider || assistant.model !== selected.model)
              ? await resolveAuxiliaryModelRuntime({
                  chatConfig: chat,
                  selection: selected,
                  systemConfig: system,
                  modelResolver: this.options.modelResolver,
                  selectModel: this.options.selectModel,
                  signal: backgroundSignal,
                })
              : resolved)
          backgroundSignal.throwIfAborted()
          if (target.mediaGenerator)
            throw userFacingError('VALIDATION', '辅助模型需要支持文本', {
              key: 'errors.model.auxiliaryUnavailable',
            })
          auxiliaryRuntime = target
          return maintenance(target, purpose)
        }
    return {
      allowBrief: authorized,
      allowToolSetup: authorized,
      allowNextSuggestions: () =>
        assistant.enabled &&
        this.options.read().system.auxiliaryModel.nextSuggestions &&
        authorized(),
      allowSkillCapture: () =>
        assistant.enabled &&
        assistant.skillCapture &&
        this.options.read().system.auxiliaryModel.skillCapture &&
        this.options.read().system.advancedRuntime.permissionConfirmationMode ===
          permissionConfirmationMode &&
        authorized(),
      // 记忆候选不能跨提供方，也不再回退到独立的主模型请求。
      allowAutomaticMemory: () =>
        !!assistantModel &&
        (!assistant.provider || assistant.provider === resolved.providerId) &&
        authorized(),
      routeKey: createHash('sha256')
        .update(key)
        .update(stamp)
        .update(depth ?? 'auto')
        .digest('hex'),
      assistantModel,
      model: this.pool.bind(resolved, request.sessionId, capacity, 'work'),
      provider: resolved.providerId,
      confirmationMode: permissionConfirmationMode,
      toolProtocol: toolProtocol === 'auto' ? undefined : toolProtocol,
    }
  }
}

/** 创建使用产品模型服务的会话配置器。 */
export function createConversationConfiguration(
  options: ConversationConfigurationOptions
): ConversationConfigurationApi {
  return new ConversationConfiguration(options)
}
