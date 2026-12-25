import { createHash } from 'node:crypto'
import { createModelPool, type ModelPoolApi } from '@velaros-ai/velaros'

import type { ChatConfig, ChatSendRequest, SystemConfig } from '@velaros/ipc'

import type {
  AgentModelResolverApi,
  ModelDriver,
  ResolvedAgentModelRuntime,
} from '@velaros-ai/velaros/model'
import { createAiSdkModelDriver } from '@velaros-ai/velaros/model'

import { isDesktopAuxiliaryModelConfigured } from '@shared/DesktopModelCatalog'
import { userFacingError } from '@shared/UserFacingError'

import { ConversationContextCapacity } from '@velaros-ai/host-runtime/ConversationContextCapacity'
import {
  type ExecutionChatConfigResolver,
  resolveExecutionModelRuntime,
} from '../../domain/rules/ModelExecutionChatConfig'
import type { ConversationRunConfiguration } from '../../domain/types/ConversationTypes'

import { resolveAuxiliaryModelRuntime } from './AuxiliaryModelRuntime'
import { ConversationModelDriver } from '@velaros-ai/host-runtime/ConversationModelDriver'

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
  // Velar Dev 现网默认同账号两个模型流；所有会话与 worker 共用，避免互相挤掉主任务。
  private readonly pools = new Map<string, ModelPoolApi>()
  private bind(
    resolved: ResolvedAgentModelRuntime,
    id: string,
    limits: ConversationContextCapacity,
    mode: 'work' | 'maintenance'
  ): ModelDriver {
    const provider = resolved.providerId
    const pool =
      this.pools.get(provider) ?? createModelPool({ capacity: provider === 'velar-dev' ? 2 : 4 })
    this.pools.set(provider, pool)
    return pool.bind(
      new ConversationModelDriver(this.createDriver(resolved, id, limits), limits, mode)
    )
  }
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
    const maintenance = (target: ResolvedAgentModelRuntime) =>
      this.bind(
        target,
        request.sessionId,
        new ConversationContextCapacity(target.contextWindow),
        'maintenance'
      )
    const assistantModel = !assistant.enabled
      ? false
      : async (backgroundSignal: AbortSignal) => {
          backgroundSignal.throwIfAborted()
          const target = isDesktopAuxiliaryModelConfigured(assistant)
            ? await resolveAuxiliaryModelRuntime({
                chatConfig: chat,
                selection: selected,
                systemConfig: system,
                modelResolver: this.options.modelResolver,
                selectModel: this.options.selectModel,
                signal: backgroundSignal,
              })
            : resolved
          backgroundSignal.throwIfAborted()
          if (target.mediaGenerator)
            throw userFacingError('VALIDATION', '辅助模型需要支持文本', {
              key: 'errors.model.auxiliaryUnavailable',
            })
          return maintenance(target)
        }
    return {
      allowBrief: authorized,
      allowToolSetup: () => assistant.enabled && authorized(),
      allowNextSuggestions: () =>
        assistant.enabled &&
        this.options.read().system.auxiliaryModel.nextSuggestions &&
        authorized(),
      allowSkillCapture: () =>
        assistant.enabled &&
        assistant.skillCapture &&
        this.options.read().system.auxiliaryModel.skillCapture &&
        authorized(),
      allowAutomaticMemory: authorized,
      // 记忆只使用本轮提供方。辅助模型关闭或跨提供方时，单独绑定主模型的后台调用。
      memoryModel:
        assistantModel && (!assistant.provider || assistant.provider === resolved.providerId)
          ? assistantModel
          : async (signal) => {
              signal.throwIfAborted()
              return maintenance(resolved)
            },
      routeKey: createHash('sha256').update(key).update(stamp).digest('hex'),
      assistantModel,
      model: this.bind(resolved, request.sessionId, capacity, 'work'),
      provider: resolved.providerId,
      confirmationMode: permissionConfirmationMode,
      toolProtocol: toolProtocol === 'auto' ? undefined : toolProtocol,
    }
  }

  private createDriver(
    resolved: ResolvedAgentModelRuntime,
    sessionId: string,
    capacity: ConversationContextCapacity
  ): ModelDriver {
    return createAiSdkModelDriver({
      id: resolved.model.startsWith(`${resolved.providerId}/`)
        ? resolved.model
        : `${resolved.providerId}/${resolved.model}`,
      model: resolved.provider(resolved.model, {
        ...resolved.modelRequestOptions,
        runtimeContext: {
          ...resolved.modelRequestOptions?.runtimeContext,
          sessionId,
        },
      }),
      limits: {
        contextTokens: capacity.contextTokens,
        outputTokens: capacity.outputTokens,
        inputTokens: capacity.inputTokens,
      },
    })
  }
}

/** 创建使用产品模型服务的会话配置器。 */
export function createConversationConfiguration(
  options: ConversationConfigurationOptions
): ConversationConfigurationApi {
  return new ConversationConfiguration(options)
}
