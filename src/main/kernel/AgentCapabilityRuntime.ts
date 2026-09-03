import {
  AgentCapabilityEventPublisher,
  type AgentCapabilityExecutionContext,
  type AgentCapabilityRuntime,
  type AgentExecutionConfig,
  ExecutionEventBus,
  type SoloExecutionService,
} from '@velaros-ai/agent'
import { parseAgentCapabilityExecuteEnvelopeV1 } from '@velaros-ai/agent/protocol/agent-capability'
import { isFunction, isPresent, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ModelMessage } from 'ai'
import { z } from 'zod'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  WorkspaceSpaceKind,
  WorkspaceSpaceKindValues,
} from '@shared/capabilities/DesktopCapabilityScopes'

import type { WorkspaceRuntime } from '../bootstrap/RuntimeTypes'

interface DesktopAgentExecutionSource {
  productId: string
  sessionId: string
  correlationId?: string
}

interface DesktopAgentExecuteInput {
  executionId: string
  source: DesktopAgentExecutionSource
  sourceScopeMetadata?: Record<string, unknown>
  messages: ModelMessage[]
  config: AgentExecutionConfig & {
    surfaceProfile?: unknown
  }
}

const DesktopAgentModelSelectionSchema = z
  .object({
    provider: z.string().trim().min(1).max(128),
    model: z.string().trim().min(1).max(512),
    apiKey: z.string().max(16_384).optional(),
    baseURL: z.string().max(4_096).optional(),
    reasoningLevel: z.string().optional(),
    thinkingDepth: z.string().optional(),
  })
  .strict()

const DesktopAgentConfigSchema = z
  .object({
    modelSelection: DesktopAgentModelSelectionSchema,
    locale: z.string().optional(),
    sessionId: z.string().trim().min(1).max(512).optional(),
    windowId: z.number().int().optional(),
    promptFeatures: z.array(z.string()).optional(),
    executionModes: z.array(z.enum(['goal', 'plan'])).optional(),
    executionIsolationEnabled: z.boolean().optional(),
    scope: z.string().optional(),
    reasoningLevel: z.string().optional(),
    thinkingDepth: z.string().optional(),
    selectedSkillIds: z.array(z.string()).optional(),
    skillArguments: z.string().optional(),
    toolSurfaceProfile: z.string().optional(),
    runProfile: z.string().optional(),
    // 安全轴刻意**不在 payload 里**：`permissionConfirmationMode` 曾经是调用方自带字段
    // （且只校验到「是个字符串」，拼错就静默落 standard-open）。那等于把「要不要弹确认卡」
    // 的决定权交给被管制方——mod / 外部执行体在自己的 config 里写 never-ask 就能顶掉
    // 用户在设置页调紧的策略。现在一律从宿主 ConfigService 单源解析；schema 是 strict，
    // 旧调用方继续传（含已删除的 `grantedPermissions`）会得到 VALIDATION 报错而不是被静默采信。
    //
    // `unattended` 保留：它只会**收紧**（无人值守拒绝一切非低风险审批、禁后台命令），
    // 调用方自认无人值守是诚实声明，没有放宽的口子。
    unattended: z.boolean().optional(),
    agentSurfaceId: z.string().optional(),
    developerContext: z.unknown().optional(),
    sessionLineage: z.unknown().optional(),
    surfaceProfile: z.unknown().optional(),
  })
  .strict()

const DesktopAgentExecutionScopeSchema = z
  .object({
    resourceId: z.string().trim().min(1).max(4_096).optional(),
    // 空间全集从枚举派生，不手抄成员：手抄的那份漏了新空间会把合法请求判成非法，
    // 且错误只在跑到那个空间时才出现（与 RequestValidation 同款写法）。
    surface: z.enum(WorkspaceSpaceKindValues).optional(),
    capabilityScope: z.enum(WorkspaceSpaceKindValues).optional(),
  })
  .passthrough()

const DesktopAgentConfigObjectSchema = z.custom<Record<string, unknown>>(
  (input) => typeof input === 'object' && input !== null && !Array.isArray(input),
  { message: 'Desktop Agent config is invalid' }
)

interface DesktopAgentCapabilityHooks {
  /**
   * 权限确认策略的**唯一权威源**：宿主用户设置（`advancedRuntime.permissionConfirmationMode`）。
   *
   * 与 {@link ChatExecutionCoordinator} 读的是同一处。缺省不接线时回落 `standard-open`
   * ——最保守的那一档，不是调用方说了算的那一档。
   */
  resolvePermissionConfirmationMode?(): AgentExecutionConfig['permissionConfirmationMode']
  buildConsumeTurnContextNote?(
    sessionId: string,
    space: WorkspaceSpaceKind
  ): (() => string | null) | undefined
  bindBackgroundJobs?(sessionId: string): {
    awaitPendingBackgroundJobs?: DesktopAwaitPendingBackgroundJobs
    readBackgroundJobOutput?: (input: unknown) => Promise<unknown>
    waitBackgroundJobs?: (input: unknown) => Promise<unknown>
    cancelBackgroundJob?: (input: unknown) => Promise<unknown>
  }
}

interface DesktopImplicitBackgroundWaitInput {
  signal?: AbortSignal
  onWaiting?: () => void
}

type DesktopAwaitPendingBackgroundJobs = (
  input?: DesktopImplicitBackgroundWaitInput
) => Promise<boolean>

/**
 * 已发布的 agent 0.6.7 只有 wait-all；新 runtime 额外提供隐式收尾专用的 wait-any。
 * 这里采用结构化能力探测，让 Desktop 可以先落装配代码而不依赖尚未发布的新类型。
 */
interface DesktopBackgroundJobWaitCompatibilityPort {
  waitForSession(sessionId: string, input: Record<string, never>): Promise<readonly unknown[]>
  waitForNextTerminalForSession?(
    sessionId: string,
    input?: DesktopImplicitBackgroundWaitInput
  ): Promise<unknown>
}

function createDesktopImplicitBackgroundWait(
  jobs: DesktopBackgroundJobWaitCompatibilityPort,
  sessionId: string
): DesktopAwaitPendingBackgroundJobs {
  return async (input = {}) => {
    const waitForNextTerminal = jobs.waitForNextTerminalForSession
    if (isFunction(waitForNextTerminal)) {
      const snapshot = await waitForNextTerminal.call(jobs, sessionId, {
        signal: input.signal,
        onWaiting: input.onWaiting,
      })
      return isPresent(snapshot)
    }

    const snapshots = await jobs.waitForSession(sessionId, {})
    return snapshots.length > 0
  }
}

function parseAgentConfig(value: unknown): DesktopAgentExecuteInput['config'] {
  const configObject = DesktopAgentConfigObjectSchema.safeParse(value)
  if (!configObject.success) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  const parsedConfig = DesktopAgentConfigSchema.safeParse(configObject.data)
  if (!parsedConfig.success) {
    throw new AppError('VALIDATION', 'Desktop Agent execution input is invalid')
  }
  return parsedConfig.data as DesktopAgentExecuteInput['config']
}

function parseDesktopAgentExecuteInput(input: unknown): DesktopAgentExecuteInput {
  const envelope = parseAgentCapabilityExecuteEnvelopeV1(input)
  return {
    executionId: envelope.execution.id,
    source: envelope.execution.source,
    ...(envelope.execution.scopeMetadata === undefined
      ? {}
      : { sourceScopeMetadata: envelope.execution.scopeMetadata }),
    messages: [...envelope.messages],
    config: parseAgentConfig(envelope.config),
  }
}

interface DesktopAgentExecutionScope {
  run<T>(
    sourceSessionId: string,
    sourceScopeMetadata: Record<string, unknown> | undefined,
    action: () => Promise<T>
  ): Promise<T>
}

function createDesktopAgentExecutionScope(
  workspaceRuntime: WorkspaceRuntime
): DesktopAgentExecutionScope {
  return {
    run: async (sourceSessionId, sourceScopeMetadata, action) => {
      const parsedScope = DesktopAgentExecutionScopeSchema.safeParse(sourceScopeMetadata ?? {})
      if (!parsedScope.success) {
        throw new AppError('VALIDATION', 'Desktop Agent execution scope metadata is invalid')
      }
      const surface = parsedScope.data.surface
      if (surface && getSpaceDescriptor(surface).binding === 'root') {
        const resourceId = parsedScope.data.resourceId
        if (!resourceId) {
          throw new AppError(
            'VALIDATION',
            'Project Agent execution requires scopeMetadata.resourceId'
          )
        }
        return workspaceRuntime.workspaceRootService.runWithRootOverride(
          sourceSessionId,
          resourceId,
          action
        )
      }
      return workspaceRuntime.workspaceRootService.runWithSessionContext(sourceSessionId, action)
    },
  }
}

class DesktopAgentCapabilityRuntime implements AgentCapabilityRuntime {
  private readonly log = Log.tag('DesktopAgentCapabilityRuntime')

  public constructor(
    private readonly execution: SoloExecutionService,
    private readonly executionScope?: DesktopAgentExecutionScope,
    private readonly hooks?: DesktopAgentCapabilityHooks
  ) {}

  public async execute(
    _scope: unknown,
    rawInput: unknown,
    context: AgentCapabilityExecutionContext
  ): Promise<unknown> {
    const input = parseDesktopAgentExecuteInput(rawInput)
    const publisher = new AgentCapabilityEventPublisher(
      (type, payload) => context.publish(type, payload),
      {
        id: input.executionId,
        source: input.source,
        ...(input.sourceScopeMetadata === undefined
          ? {}
          : { scopeMetadata: input.sourceScopeMetadata }),
      },
      (error) => {
        this.log.debug('Kernel Agent event delivery failed', { error })
      }
    )
    const publish = (channel: 'agent' | 'state' | 'debug', payload: unknown): void => {
      publisher.enqueue(channel, payload)
    }
    const events = new ExecutionEventBus({
      agent: (payload) => publish('agent', payload),
      state: (payload) => publish('state', payload),
      debug: (payload) => publish('debug', payload),
    })
    const scope = DesktopAgentExecutionScopeSchema.parse(input.sourceScopeMetadata ?? {})
    const space =
      scope.surface ??
      scope.capabilityScope ??
      (typeof input.config.scope === 'string'
        ? (input.config.scope as WorkspaceSpaceKind)
        : WorkspaceSpaceKind.System)
    const backgroundHooks = this.hooks?.bindBackgroundJobs?.(input.source.sessionId) ?? {}
    const consumeTurnContextNote = this.hooks?.buildConsumeTurnContextNote?.(
      input.source.sessionId,
      space
    )
    const {
      surfaceProfile,
      unattended: requestedUnattended,
      agentSurfaceId: requestedSurfaceId,
      ...restConfig
    } = input.config
    const config: AgentExecutionConfig = {
      ...restConfig,
      ...(surfaceProfile === undefined ? {} : { surfaceProfile: surfaceProfile as never }),
      scope: space,
      agentSurfaceId: (requestedSurfaceId as AgentExecutionConfig['agentSurfaceId']) ?? 'chat',
      // 安全轴一律宿主解析：调用方（mod / 外部执行体 / 未来第三方 pack）无从参与。
      permissionConfirmationMode:
        this.hooks?.resolvePermissionConfirmationMode?.() ?? 'standard-open',
      unattended: requestedUnattended ?? false,
      ...(consumeTurnContextNote === undefined ? {} : { consumeTurnContextNote }),
      ...backgroundHooks,
    } as AgentExecutionConfig
    const run = () =>
      this.execution.run({
        sourceSessionId: input.source.sessionId,
        sourceScopeMetadata: input.sourceScopeMetadata,
        messages: input.messages,
        config,
        abortSignal: context.signal,
        events,
      })
    try {
      return await (this.executionScope
        ? this.executionScope.run(input.source.sessionId, input.sourceScopeMetadata, run)
        : run())
    } finally {
      await publisher.closeAndDrain()
    }
  }
}

export {
  createDesktopAgentExecutionScope,
  createDesktopImplicitBackgroundWait,
  DesktopAgentCapabilityRuntime,
}
