import { randomUUID } from 'node:crypto'

import type { ModelMessage } from 'ai'
import { z } from 'zod'

import {
  DefaultEnabledToolCategories,
  WorkspaceBundleMemberIds,
} from '@velaros/core/constants/toolCategories'
import {
  AgentPermissionPolicy,
  type CodingContextCoordinator,
  createOrchestratorRuntimeState,
  resolveSoloLoopTools,
  type SoloProfile,
} from '@velaros/agent-runtime'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import {
  getToolCategoriesForPromptFeatures,
  normalizePromptFeatures,
} from '@velaros/core/constants/promptFeatures'
import { AppError } from '@shared/error'
import type {
  ChatPromptFeatureId,
  SelfIterationEventRecord,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationRuntimeContextTool,
  SelfIterationRuntimeOrchestratorPhase,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverActionRoute,
  SelfIterationSupervisorTakeoverIntent,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationToolProbeResult,
  SessionPermissionApprovalMode,
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
  ToolExecutionApi,
  ToolPermission,
} from '@shared/types'

import { CodingSessionTracker } from '../agent/CodingSessionTracker'
import type { RunContext } from '../agent/context/RunContext'
import type { ToolContextBuilder } from '../agent/context/ToolContext'
import { OrchestratorReplayAudit } from '../agent/OrchestratorReplay'
import type { ModelRuntime } from '../agent/runtime/ModelRuntime'
import type { ConfigService } from '../config/Service'
import type { ExecutionService } from '../execution/domain/ExecutionService'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'
import type { SystemDomainService } from '../system/domain/Service'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolBrowserRuntimeApi } from '../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'

import type { SelfIterationDomainService } from './Domain'
import { resolvePluginPromptFeaturesForProfile } from './PluginProfileConfig'

interface SelfIterationToolProbeServiceDependencies {
  contextHelper: ToolContextBuilder
  runContextHelper: RunContext
  codingContextCoordinator: CodingContextCoordinator
  runtimeHelper: ModelRuntime
  executionService: ExecutionService
  soloModeProfile: SoloProfile
  toolRegistry: ToolRegistry
  memoryDomainService: MemoryDomain
  knowledgeDomainService: KnowledgeDomain
  selfIterationDomainService: SelfIterationDomainService
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  workspaceKernelRegistry: WorkspaceKernelRegistry
  browserRuntime: ToolBrowserRuntimeApi
  configService: ConfigService
}

interface ToolRiskAssessment {
  riskLevel: 'low' | 'high'
  reasons: string[]
}

const HighRiskPermissions = new Set<ToolPermission>([
  'process:exec:unsafe',
  'system:app',
  'input:control',
])
const HighRiskWriteScopes = new Set(['system', 'any'])
const OutputPreviewMaxChars = 2_000
const SystemPromptPreviewMaxChars = 4_000
const DangerousShellPattern =
  /(?:^|[\s;&|])(?:rm\s+-rf|git\s+(?:reset|clean|checkout)\b|sudo\b|chmod\b|chown\b|mkfs\b|dd\b|kill(?:all)?\b|find\b[^;&|]*\s-delete\b)/

const TakeoverActionRouteSpecs: Array<Omit<SelfIterationSupervisorTakeoverActionRoute, 'path'>> = [
  {
    action: 'inspect-runtime-context',
    method: 'POST',
    description: '重新读取内部 AI 的真实/模拟运行时上下文。',
    requiredFields: ['workspaceRoot'],
  },
  {
    action: 'probe-tool',
    method: 'POST',
    description: '按内部 AI 可见工具和权限真实执行一个工具调用。',
    requiredFields: ['workspaceRoot', 'toolName', 'args'],
  },
  {
    action: 'append-message',
    method: 'POST',
    description: '给等待输入的内部 AI 追加消息，或写入下一回合可见的监督事件。',
    requiredFields: ['workspaceRoot', 'message'],
  },
  {
    action: 'provide-approval',
    method: 'POST',
    description: '批准或拒绝内部 AI 正在等待的确认。',
    requiredFields: ['workspaceRoot', 'decision'],
  },
  {
    action: 'run-quality',
    method: 'POST',
    description: '运行模块化质量验证，并把结果写回监督流。',
    requiredFields: ['workspaceRoot', 'status'],
  },
  {
    action: 'set-execution-profile',
    method: 'POST',
    description: '调整下一次内部 AI 执行的模式、模型、思考深度和步数。',
    requiredFields: ['workspaceRoot', 'profile'],
  },
  {
    action: 'set-permission-profile',
    method: 'POST',
    description: '调整本任务后续回合的权限策略。',
    requiredFields: ['workspaceRoot', 'profile'],
  },
  {
    action: 'set-plugin-profile',
    method: 'POST',
    description: '调整本任务后续回合的插件启用状态和配置。',
    requiredFields: ['workspaceRoot', 'profile'],
  },
  {
    action: 'abort-run',
    method: 'POST',
    description: '中断当前内部 AI run。',
    requiredFields: ['runId', 'workspaceRoot'],
  },
]

function nowIso(): string {
  return new Date().toISOString()
}

function previewOutput(output: any): Nullable<string> {
  if (!isPresent(output)) {
    return null
  }

  const raw = isString(output) ? output : JSON.stringify(output, null, 2)
  const text = raw.trim()
  if (text.isEmpty) {
    return null
  }

  return text.length > OutputPreviewMaxChars
    ? `${text.slice(0, OutputPreviewMaxChars)}\n...[truncated]`
    : text
}

function previewText(
  text: Nullable<string>,
  maxChars = SystemPromptPreviewMaxChars
): Nullable<string> {
  if (!text) {
    return null
  }

  const trimmed = text.trim()
  if (trimmed.isEmpty) {
    return null
  }

  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars)}\n...[truncated]` : trimmed
}

function normalizeProbeArgs(
  value: LooseOptional<Record<string, any>>
): Record<string, any> {
  return isPlainObject(value) ? value : {}
}

function normalizeOrchestratorPhase(
  value: LooseOptional<SelfIterationRuntimeOrchestratorPhase>
): SelfIterationRuntimeOrchestratorPhase {
  return value === 'Replay' || value === 'Mutate' || value === 'Verify' || value === 'Synthesis'
    ? value
    : 'Discovery'
}

function shouldUseOrchestrator(
  profile: LooseOptional<SelfIterationSupervisorProbeToolRequest['executionProfile']>
): boolean {
  return profile?.agentMode === 'team' || profile?.orchestratorMode === 'on'
}

function normalizeRuntimeMessages(
  request: SelfIterationSupervisorRuntimeContextRequest
): ModelMessage[] {
  const messages = request.messages
  if (hasArrayItems(messages)) {
    return messages
      .map((message): Nullable<ModelMessage> => {
        if (!isPlainObject(message)) {
          return null
        }
        const role = message.role
        if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool') {
          return null
        }
        return {
          role,
          content: message.content as ModelMessage['content'],
        } as ModelMessage
      })
      .filter((message): message is ModelMessage => !!message)
  }

  return [
    {
      role: 'user',
      content: request.message?.trim() || '请基于当前任务上下文分析并执行下一步。',
    },
  ]
}

function resolvePermissionApprovalMode(
  request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
): SessionPermissionApprovalMode {
  return request.permissionProfile?.approvalMode === 'full-access' ? 'full-access' : 'low-risk'
}

function isHighRiskCapability(capabilities: LooseOptional<ToolCapabilitySchema>): boolean {
  if (!capabilities) {
    return false
  }

  if (capabilities.process?.execution === 'dangerous' || capabilities.filesystem?.write === 'any') {
    return true
  }

  return (capabilities.writeScopes ?? []).some((scope) => HighRiskWriteScopes.has(scope))
}

function isDangerousShellProbe(toolName: string, args: Record<string, any>): boolean {
  if (toolName !== 'run_command') {
    return false
  }

  const command = args.command
  return isString(command) && DangerousShellPattern.test(command.trim())
}

function buildToolProbeNextActions(
  status: SelfIterationToolProbeResult['status'],
  toolName: string,
  error: Nullable<string>
): string[] {
  switch (status) {
    case 'passed':
      return [
        `外部 AI 可以把 ${toolName} 标记为当前会话配置下可用，并继续用同一参数面排查内部 AI 的执行链路。`,
        '如需验证插件能力，请换用对应 pluginProfile 后再次 probe，而不是只看静态工具清单。',
      ]
    case 'blocked':
      return [
        '先确认本次 probe 是否确实需要高风险能力；需要时显式传入 full-access 权限配置和 allowHighRisk。',
        `修复内部 AI 前，外部 AI 应先把 ${toolName} 的可见性、插件配置或权限边界调整到可执行状态。`,
      ]
    default:
      break
  }

  return [
    `根据 ${toolName} 的真实错误修复工具参数、插件上下文或底层实现，再重新运行同一 probe。`,
    error ? `当前失败原因：${error}` : '当前失败没有返回可读错误，请查看主进程日志或工具输出预览。',
  ]
}

function normalizeTakeoverIntent(
  value: LooseOptional<SelfIterationSupervisorTakeoverIntent>
): SelfIterationSupervisorTakeoverIntent {
  return value === 'act' ||
    value === 'verify' ||
    value === 'repair' ||
    value === 'promote' ||
    value === 'handoff'
    ? value
    : 'inspect'
}

function buildTakeoverActionRoutes(taskId: string): SelfIterationSupervisorTakeoverActionRoute[] {
  const taskPath = `/tasks/${encodeURIComponent(taskId)}`
  const pathByAction = {
    'abort-run': '/runs/abort',
    'append-message': `${taskPath}/append-message`,
    'inspect-runtime-context': `${taskPath}/runtime-context`,
    'probe-tool': `${taskPath}/tool-probe`,
    'provide-approval': `${taskPath}/approval`,
    'record-supervisor-turn': `${taskPath}/supervisor-turn`,
    'record-supervisor-evaluation': `${taskPath}/supervisor-evaluation`,
    'run-quality': `${taskPath}/quality`,
    'set-execution-profile': `${taskPath}/execution-profile`,
    'set-permission-profile': `${taskPath}/permission-profile`,
    'set-plugin-profile': `${taskPath}/plugin-profile`,
    'takeover-turn': `${taskPath}/takeover-turn`,
  } satisfies Record<SelfIterationSupervisorControlAction, string>

  return TakeoverActionRouteSpecs.map((route) => ({
    ...route,
    path: pathByAction[route.action],
  }))
}

function buildTakeoverProtocol(): string[] {
  return [
    '先读取 runtimeContext，确认内部 AI 当前看到的 system prompt、消息历史、工具清单和权限配置。',
    '如果要验证工具，使用同一 taskId/sessionId/profile 调用 probe-tool；不要只靠静态说明判断工具可用。',
    '如果内部 AI 卡住，按需使用 append-message、provide-approval 或 abort-run；每个动作都会进入监督流。',
    '完成一轮观察、决策、动作后，再记录 record-supervisor-turn 或发起下一次 takeover-turn，保证页面和后续外部 AI 能复盘。',
  ]
}

function nextActionsForTakeover(intent: SelfIterationSupervisorTakeoverIntent): string[] {
  const common = [
    '用 actionRoutes 中的接口执行下一步，保持 taskId/sessionId/profile 一致。',
    '执行真实工具前先确认 runtimeContext.allowedTools 与工具 schema，必要时用 probe-tool 做最小参数验证。',
  ]

  switch (intent) {
    case 'act':
      return ['选择一个最小可验证工具动作并通过 probe-tool 执行。', ...common]
    case 'verify':
      return ['运行模块化质量验证或先 probe 相关测试工具，再把结果写回监督流。', ...common]
    case 'repair':
      return ['先定位内部 AI 卡点，再追加修复指令或提交 repair task。', ...common]
    case 'promote':
      return ['确认质量证据通过，记录 supervisor-turn 并交接后续处理。', ...common]
    case 'handoff':
      return ['整理外部 AI 已观察和已执行动作，记录 supervisor-turn 后交接。', ...common]
    default:
      return [
        '先完成内部 AI 视角复盘，再决定 probe-tool、append-message、approval 或 quality。',
        ...common,
      ]
  }
}

/** 外部 supervisor 工具试调用服务：按内部 Agent 上下文真实执行单个工具并写回监督账本。 */
class SelfIterationToolProbeService {
  private readonly permissionPolicy = new AgentPermissionPolicy()
  private readonly replayAudit: OrchestratorReplayAudit

  constructor(private readonly dependencies: SelfIterationToolProbeServiceDependencies) {
    this.replayAudit = new OrchestratorReplayAudit(dependencies.toolRegistry)
  }

  /** 试调用一个内部工具，返回可见性、权限、输出、错误和可审计事件。 */
  public async probeTool(
    request: SelfIterationSupervisorProbeToolRequest
  ): Promise<SelfIterationToolProbeResult> {
    const startedAt = nowIso()
    const startedMs = Date.now()
    const sessionId = request.sessionId?.trim() || `tool-probe:${request.taskId}`
    const requestedBy = toNullable(request.requestedBy?.trim() || null)
    const args = normalizeProbeArgs(request.args)
    const allowHighRisk = this.shouldAllowHighRisk(request)

    this.dependencies.workspaceRootService.setActiveRoot(sessionId, request.workspaceRoot)

    return this.dependencies.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const promptFeatures = this.resolvePromptFeatures(request)
      const toolContextBundle = this.buildToolContextBundle(request, sessionId, promptFeatures)
      const descriptor = this.dependencies.toolRegistry.getDescriptor(request.toolName)
      const permissions = descriptor?.permissions ?? []
      const categoryId = toNullable(descriptor?.categoryId)
      const visible = toolContextBundle.allowedTools.includes(request.toolName)
      const risk = this.assessRisk(
        request.toolName,
        args,
        descriptor?.capabilities,
        permissions,
        categoryId
      )
      const preflightError = this.resolvePreflightError({
        toolName: request.toolName,
        descriptorFound: Boolean(descriptor),
        visible,
        risk,
        allowHighRisk,
      })

      const executionResult = preflightError
        ? {
            ok: false as const,
            error: preflightError,
            output: {
              error: this.isBlockedError(preflightError) ? 'tool_unavailable' : 'tool_blocked',
              reason: preflightError,
              toolName: request.toolName,
            },
          }
        : await this.replayAudit.executeTool({
            toolCallId: `tool-probe:${request.taskId}:${Date.now()}`,
            toolName: request.toolName,
            args,
            toolContext: toolContextBundle.toolContext,
          })
      const completedAt = nowIso()
      const error = executionResult.ok ? null : executionResult.error
      const status = preflightError
        ? 'blocked'
        : executionResult.ok
          ? 'passed'
          : this.isBlockedError(error)
            ? 'blocked'
            : 'failed'
      const output = executionResult.output
      const outputPreview = previewOutput(output)
      const baseResult: SelfIterationToolProbeResult = {
        schemaVersion: 1,
        kind: 'velaros.selfIterationToolProbe',
        generatedAt: completedAt,
        taskId: request.taskId,
        workspaceRoot: request.workspaceRoot,
        runId: toNullable(request.runId),
        sessionId,
        requestedBy,
        toolName: request.toolName,
        status,
        visible,
        categoryId,
        permissions,
        promptFeatures,
        enabledToolCategories: toolContextBundle.enabledToolCategories,
        availableToolCount: toolContextBundle.allowedTools.length,
        allowHighRisk,
        startedAt,
        completedAt,
        durationMs: Date.now() - startedMs,
        output,
        outputPreview,
        error,
        event: null,
        nextActions: buildToolProbeNextActions(status, request.toolName, error),
      }
      const event = this.recordProbeEvent(request, baseResult, risk.reasons)
      return { ...baseResult, event }
    })
  }

  /** 获取外部 AI 可复盘的一轮内部模型运行时上下文。 */
  public async inspectRuntimeContext(
    request: SelfIterationSupervisorRuntimeContextRequest
  ): Promise<SelfIterationRuntimeContextProbeResult> {
    const generatedAt = nowIso()
    const sessionId = request.sessionId?.trim() || `runtime-context:${request.taskId}`
    const requestedBy = toNullable(request.requestedBy?.trim() || null)
    const includeSystemPrompt = request.includeSystemPrompt
      ? true
      : !isBoolean(request.includeSystemPrompt)
    const includeToolSchemas = request.includeToolSchemas
      ? true
      : !isBoolean(request.includeToolSchemas)
    const preferLiveContext = request.preferLiveContext
      ? true
      : !isBoolean(request.preferLiveContext)

    this.dependencies.workspaceRootService.setActiveRoot(sessionId, request.workspaceRoot)

    return this.dependencies.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const promptFeatures = this.resolvePromptFeatures(request)
      const toolContextBundle = this.buildToolContextBundle(request, sessionId, promptFeatures)
      const liveContext = preferLiveContext
        ? this.dependencies.executionService.getLatestTurnContextForSourceSession(sessionId)
        : null
      const syntheticContext = liveContext
        ? null
        : await this.buildSyntheticTurnContext(
            request,
            sessionId,
            promptFeatures,
            toolContextBundle
          )
      const turnContext = toNullable(liveContext?.turnContext ?? syntheticContext?.turnContext)
      const source = liveContext ? 'latest-execution' : 'synthetic-probe'
      const systemPrompt = includeSystemPrompt ? toNullable(turnContext?.systemPrompt) : null
      const tools = this.buildRuntimeToolCatalog(toolContextBundle.allowedTools, includeToolSchemas)
      const identity = {
        taskId: request.taskId,
        workspaceRoot: request.workspaceRoot,
        runId: toNullable(request.runId),
        sessionId,
        requestedBy,
      }
      const runtime = {
        source,
        executionId: toNullable(liveContext?.execution.id),
        agentMode: request.executionProfile?.agentMode ?? 'solo',
        orchestratorMode: shouldUseOrchestrator(request.executionProfile) ? 'on' : 'off',
        orchestratorPhase: shouldUseOrchestrator(request.executionProfile)
          ? normalizeOrchestratorPhase(request.orchestratorPhase)
          : null,
        model: toNullable(turnContext?.roleRuntimeModel ?? syntheticContext?.model),
      } satisfies Pick<
        SelfIterationRuntimeContextProbeResult,
        'agentMode' | 'executionId' | 'model' | 'orchestratorMode' | 'orchestratorPhase' | 'source'
      >
      const toolsSnapshot = {
        promptFeatures,
        enabledToolCategories: toolContextBundle.enabledToolCategories,
        allowedTools: toolContextBundle.allowedTools,
        toolCount: tools.length,
        tools,
      }
      const promptSnapshot = {
        turnContext,
        systemPrompt,
        systemPromptPreview: previewText(systemPrompt),
        messages: turnContext?.messages ?? [],
        promptSegmentCount: turnContext?.promptSegments.length ?? 0,
        skippedPromptSegmentCount: turnContext?.skippedPromptSegments.length ?? 0,
        devEnvironmentContext: toNullable(turnContext?.devEnvironmentContext),
      }
      const result: SelfIterationRuntimeContextProbeResult = {
        schemaVersion: 1,
        kind: 'velaros.selfIterationRuntimeContextProbe',
        generatedAt,
        ...identity,
        ...runtime,
        ...toolsSnapshot,
        ...promptSnapshot,
        event: null,
        nextActions: [
          source === 'latest-execution'
            ? '这是内部 AI 最近一次真实发送给模型的 turn context；外部 AI 可据此复盘 prompt、工具可见性和消息历史。'
            : '当前没有可复用的真实 turn context，已用同一套运行时构建器生成 synthetic probe；如需现场复盘，请在内部 AI 运行中再次 inspect。',
          '需要验证具体工具效果时，用同一 taskId/sessionId/profile 调用 probe-tool，避免只凭静态工具说明判断。',
        ],
      }
      const event = this.recordRuntimeContextEvent(request, result)
      return { ...result, event }
    })
  }

  /** 外部 AI 开始一个可审计的接管回合，获取内部视角和可执行控制面。 */
  public async takeoverTurn(
    request: SelfIterationSupervisorTakeoverTurnRequest
  ): Promise<SelfIterationSupervisorTakeoverTurnResult> {
    const intent = normalizeTakeoverIntent(request.intent)
    const runtimeContext = await this.inspectRuntimeContext({
      ...request,
      message: request.instruction,
      recordEvent: false,
    })
    const result: SelfIterationSupervisorTakeoverTurnResult = {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorTakeoverTurn',
      generatedAt: nowIso(),
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: runtimeContext.runId,
      sessionId: runtimeContext.sessionId,
      requestedBy: toNullable(request.requestedBy?.trim() || null),
      instruction: request.instruction,
      intent,
      observations: request.observations ?? [],
      completedActions: request.completedActions ?? [],
      runtimeContext,
      actionRoutes: buildTakeoverActionRoutes(request.taskId),
      takeoverProtocol: buildTakeoverProtocol(),
      event: null,
      nextActions: nextActionsForTakeover(intent),
    }
    const event = this.recordTakeoverTurnEvent(request, result)
    return { ...result, event }
  }

  private async buildSyntheticTurnContext(
    request: SelfIterationSupervisorRuntimeContextRequest,
    sessionId: string,
    promptFeatures: ChatPromptFeatureId[],
    bundle: ReturnType<SelfIterationToolProbeService['buildToolContextBundle']>
  ): Promise<{
    model: SelfIterationRuntimeContextProbeResult['model']
    turnContext: NonNullable<SelfIterationRuntimeContextProbeResult['turnContext']>
  }> {
    const systemConfig = this.dependencies.configService.systemConfig
    const chatConfig = this.dependencies.configService.chatConfig
    const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: request.executionProfile?.providerId,
      model: request.executionProfile?.modelId,
    })
    const messages = normalizeRuntimeMessages(request)
    const hasProjectWorkspace =
      this.dependencies.workspaceRootService.hasActiveProjectRoot(sessionId) &&
      !this.dependencies.workspaceRootService.isBrowserModeActive(sessionId)
    const thinkingDepth = request.executionProfile?.thinkingDepth ?? systemConfig.thinkingDepth
    const codingSignals = hasProjectWorkspace
      ? await this.dependencies.codingContextCoordinator.collectSignals(messages, {
          maxSteps: request.executionProfile?.maxSteps,
          developerContext: 'self-iteration-workbench',
          thinkingDepth,
        })
      : null
    const maxSteps = this.dependencies.runtimeHelper.getMaxSteps({
      maxSteps: request.executionProfile?.maxSteps,
    })
    const roleRuntime = await this.dependencies.runtimeHelper.resolveRoleRuntime(
      {
        provider: effectiveChatConfig.provider,
        model: effectiveChatConfig.model,
        apiKey: effectiveChatConfig.apiKey,
        baseURL: effectiveChatConfig.baseURL,
        thinkingDepth,
      },
      {
        providerRuntimeConfigs: systemConfig.providerRuntimeConfigs,
        openRouter: systemConfig.openRouter,
      }
    )
    const prompt = await this.dependencies.runContextHelper.buildSoloModeSystemPrompt({
      chatConfig: effectiveChatConfig,
      systemConfig,
      messages,
      roleResolution: bundle.resolution,
      toolContext: bundle.toolContext,
      codingSignals,
      promptFeatures,
      thinkingDepth,
      stepBudget: {
        turn: 1,
        maxSteps,
      },
    })
    const model = {
      provider: roleRuntime.providerId,
      model: roleRuntime.model,
      contextWindow: toNullable(roleRuntime.contextWindow),
      resolutionSource: roleRuntime.resolutionSource,
      resolutionTrace: roleRuntime.resolutionTrace,
      fallbackReason: toNullable(roleRuntime.fallbackReason),
    }

    return {
      model,
      turnContext: this.dependencies.runContextHelper.buildTurnContextPayload({
        turn: 1,
        roleResolution: bundle.resolution,
        roleRuntimeModel: model,
        systemPrompt: prompt.systemPrompt,
        devEnvironmentContext: prompt.devEnvironmentContext,
        stableCutoff: prompt.stableCutoff,
        promptSegments: prompt.promptSegments,
        skippedPromptSegments: prompt.skippedPromptSegments,
        recalledMemories: prompt.recalledMemories,
        history: messages,
        toolContext: bundle.toolContext,
        allowedTools: bundle.allowedTools,
      }),
    }
  }

  private buildRuntimeToolCatalog(
    allowedTools: string[],
    includeToolSchemas: boolean
  ): SelfIterationRuntimeContextTool[] {
    return allowedTools.map((toolName) => {
      const descriptor = this.dependencies.toolRegistry.getDescriptor(toolName)
      const tool = this.dependencies.toolRegistry.get(toolName)
      return {
        name: toolName,
        description: descriptor?.description ?? tool?.description ?? '',
        categoryId: toNullable(descriptor?.categoryId),
        permissions: descriptor?.permissions ?? tool?.permissions ?? [],
        capabilities: toNullable(descriptor?.capabilities ?? tool?.capabilities),
        inputSchema: includeToolSchemas && tool ? this.toJsonSchema(tool.schema) : null,
      }
    })
  }

  private toJsonSchema(schema: z.ZodType): Nullable<Record<string, any>> {
    try {
      const jsonSchema = z.toJSONSchema(schema)
      return isPlainObject(jsonSchema) ? jsonSchema : null
    } catch (error) {
      return {
        error: `Failed to serialize tool schema: ${AppError.from(error).message}`,
      }
    }
  }

  private resolvePromptFeatures(
    request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
  ): ChatPromptFeatureId[] {
    return normalizePromptFeatures(
      resolvePluginPromptFeaturesForProfile(request.workspaceRoot, request.pluginProfile)
    )
  }

  private buildToolContextBundle(
    request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest,
    sessionId: string,
    promptFeatures: ChatPromptFeatureId[]
  ): {
    availableToolCount: number
    enabledToolCategories: ToolCategoryId[]
    allowedTools: string[]
    resolution: ReturnType<SoloProfile['resolve']>
    toolContext: ReturnType<ToolContextBuilder['buildToolContext']>
  } {
    const systemConfig = this.dependencies.configService.systemConfig
    const chatConfig = this.dependencies.configService.chatConfig
    const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: request.executionProfile?.providerId,
      model: request.executionProfile?.modelId,
    })
    const hasProjectWorkspace =
      this.dependencies.workspaceRootService.hasActiveProjectRoot(sessionId) &&
      !this.dependencies.workspaceRootService.isBrowserModeActive(sessionId)
    const thinkingDepth = request.executionProfile?.thinkingDepth ?? systemConfig.thinkingDepth
    const autoMemoryEnabled = systemConfig.memory.autoMemoryEnabled && thinkingDepth !== 'fast'
    const initialToolCategories = [
      ...new Set<ToolCategoryId>([
        ...DefaultEnabledToolCategories,
        ...(hasProjectWorkspace ? WorkspaceBundleMemberIds : []),
        ...(autoMemoryEnabled ? (['memory'] as const) : []),
        ...getToolCategoriesForPromptFeatures(promptFeatures),
      ]),
    ]
    const codingSession = new CodingSessionTracker(
      initialToolCategories,
      promptFeatures,
      initialToolCategories,
      undefined,
      {
        memoryAutonomyEnabled: autoMemoryEnabled,
        thinkingDepth,
      }
    )
    const resolution = this.dependencies.soloModeProfile.resolve({
      browserModeActive: this.dependencies.workspaceRootService.isBrowserModeActive(sessionId),
      knownToolNames: this.dependencies.toolRegistry.names,
      hasWorkspaceRoot: hasProjectWorkspace,
      selectedSkillIds: [],
    })
    const abortController = new AbortController()
    const provider = effectiveChatConfig.provider
    const model = effectiveChatConfig.model
    const orchestrator = optionalWhen((shouldUseOrchestrator(request.executionProfile)), (createOrchestratorRuntimeState({
          mode: 'on',
          phase: normalizeOrchestratorPhase(request.orchestratorPhase),
          phaseRunId: `probe:${sessionId}:${randomUUID()}`,
          workUnitId: 'external-ai-probe',
        })))
    const toolContext = this.dependencies.contextHelper.buildToolContext({
      abortController,
      config: {
        sessionId,
        windowId: 0,
        locale: 'zh-CN',
        selectedSkillIds: [],
        developerContext: 'self-iteration-workbench',
        provider,
        model,
        apiKey: effectiveChatConfig.apiKey,
        baseURL: effectiveChatConfig.baseURL,
        grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
        permissionApprovalMode: resolvePermissionApprovalMode(request),
      },
      codingSession,
      roleState: {
        getAllowedToolNames: () => resolution.allowedTools,
        getEnabledToolCategories: () => resolution.enabledToolCategories,
        getResolution: () => resolution,
      },
      disabledToolNames: systemConfig.disabledToolNames,
      memoryDomainService: this.dependencies.memoryDomainService,
      knowledgeDomainService: this.dependencies.knowledgeDomainService,
      selfIterationDomainService: this.dependencies.selfIterationDomainService,
      systemDomainService: this.dependencies.systemDomainService,
      workspaceRootService: this.dependencies.workspaceRootService,
      workspaceDomainService: this.dependencies.workspaceDomainService,
      workspaceKernelRegistry: this.dependencies.workspaceKernelRegistry,
      browserRuntime: this.dependencies.browserRuntime,
      execution: this.buildProbeExecutionApi(request),
      orchestrator,
      query: async () => {
        throw new AppError('VALIDATION', 'Tool probe 不支持通过 ctx.query 拉起子代理。')
      },
    })
    codingSession.attachToolContext(toolContext)

    return {
      availableToolCount: toolContext.listTools('enabled').length,
      enabledToolCategories: toolContext.getEnabledToolCategories(),
      allowedTools: resolveSoloLoopTools({
        configuredTools: undefined,
        roleAllowedTools: resolution.allowedTools,
        enabledToolNames: toolContext
          .listToolCategories('enabled')
          .flatMap((entry) => entry.tools.map((tool) => tool.name)),
      }),
      resolution,
      toolContext,
    }
  }

  private shouldAllowHighRisk(
    request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
  ): boolean {
    const allowHighRisk = !!(request as { allowHighRisk?: boolean }).allowHighRisk
    return (
      request.permissionProfile?.approvalMode === 'full-access' &&
      (Boolean(allowHighRisk) || Boolean(request.permissionProfile.allowHighRiskTools))
    )
  }

  private assessRisk(
    toolName: string,
    args: Record<string, any>,
    capabilities: LooseOptional<ToolCapabilitySchema>,
    permissions: ToolPermission[],
    categoryId: Nullable<ToolCategoryId>
  ): ToolRiskAssessment {
    const reasons: string[] = []
    if (categoryId === 'system-control') {
      reasons.push('system-control category')
    }
    permissions
      .filter((permission) => HighRiskPermissions.has(permission))
      .forEach((permission) => reasons.push(`permission:${permission}`))
    if (isHighRiskCapability(capabilities)) {
      reasons.push('high-risk capability schema')
    }
    if (isDangerousShellProbe(toolName, args)) {
      reasons.push('dangerous shell command')
    }

    return {
      riskLevel: reasons.isEmpty ? 'low' : 'high',
      reasons,
    }
  }

  private resolvePreflightError(input: {
    toolName: string
    descriptorFound: boolean
    visible: boolean
    risk: ToolRiskAssessment
    allowHighRisk: boolean
  }): Nullable<string> {
    if (!input.descriptorFound) {
      return `没有找到内部工具：${input.toolName}`
    }
    if (!input.visible) {
      return `当前会话配置下内部 AI 不可见该工具：${input.toolName}`
    }
    if (input.risk.riskLevel === 'high' && !input.allowHighRisk) {
      return [
        `Tool probe blocked high-risk tool: ${input.toolName}.`,
        `Reasons: ${input.risk.reasons.join(', ') || 'high-risk operation'}.`,
        'Pass a full-access permission profile and allowHighRisk=true only when this probe is intentional.',
      ].join(' ')
    }

    return null
  }

  private isBlockedError(error: Nullable<string>): boolean {
    if (!error) {
      return false
    }

    return /permission|权限|确认|不可使用|不可见|not available|blocked/i.test(error)
  }

  private buildProbeExecutionApi(
    request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
  ): ToolExecutionApi {
    const allowHighRisk = this.shouldAllowHighRisk(request)
    const approve = (options?: ToolConfirmationDecisionOptions): boolean =>
      options?.approvalRisk !== 'high' || allowHighRisk
    const executionId = `tool-probe:${request.taskId}:${
      (request as { toolName?: string }).toolName ?? 'runtime-context'
    }`
    const taskId = `${executionId}:task`

    return {
      executionId,
      awaitConfirmation: async (message, _abortSignal, options) => {
        if (!approve(options)) {
          throw new AppError('PERMISSION', `Tool probe blocked confirmation: ${message}`)
        }
      },
      awaitConfirmationDecision: async (message, _abortSignal, options) => {
        if (!approve(options)) {
          return {
            approved: false,
            message: `Tool probe blocked confirmation: ${message}`,
            autoApproved: false,
          }
        }

        return {
          approved: true,
          message: null,
          autoApproved: options?.approvalRisk !== 'high',
        }
      },
      awaitUserInput: async () => {
        throw new AppError('EXECUTION_CONTEXT_MISSING', 'Tool probe 无法代替用户输入。')
      },
      createTask: () => {
        throw new AppError('EXECUTION_CONTEXT_MISSING', 'Tool probe 无法创建执行任务。')
      },
      startTask: () => {},
      completeTask: () => {},
      failTask: () => {},
      getCurrentTaskId: () => taskId,
      getCurrentTask: () => {
        throw new AppError('EXECUTION_CONTEXT_MISSING', 'Tool probe 没有真实执行任务。')
      },
      getCurrentPlan: () => [],
      updateCurrentPlan: () => [],
      getCurrentRecommendedAction: () => null,
      getCurrentExecutionAdvice: () => null,
      validateDelegation: () => ({
        allowed: false,
        allowedNextRoles: [],
        selectedPlanStepId: null,
        reason: 'Tool probe 不允许委派子任务。',
      }),
    }
  }

  private recordProbeEvent(
    request: SelfIterationSupervisorProbeToolRequest,
    result: SelfIterationToolProbeResult,
    riskReasons: string[]
  ): Nullable<SelfIterationEventRecord> {
    if ((isPresent(request.recordEvent) && !request.recordEvent) || !request.runId) {
      return null
    }

    return this.dependencies.selfIterationDomainService.appendEvent({
      runId: request.runId,
      kind:
        result.status === 'passed'
          ? 'verification'
          : result.status === 'blocked'
            ? 'status'
            : 'error',
      title: `Tool probe ${result.status}: ${request.toolName}`,
      summary: result.error ?? result.outputPreview ?? 'Tool probe completed.',
      payload: {
        action: 'probe-tool',
        taskId: request.taskId,
        workspaceRoot: request.workspaceRoot,
        requestedBy: toNullable(request.requestedBy),
        delivery: 'external-executed',
        toolName: request.toolName,
        args: request.args ?? {},
        status: result.status,
        visible: result.visible,
        categoryId: result.categoryId,
        permissions: result.permissions,
        promptFeatures: result.promptFeatures,
        enabledToolCategories: result.enabledToolCategories,
        allowHighRisk: result.allowHighRisk,
        riskReasons,
        outputPreview: toNullable(result.outputPreview),
        error: toNullable(result.error),
      },
    })
  }

  private recordRuntimeContextEvent(
    request: SelfIterationSupervisorRuntimeContextRequest,
    result: SelfIterationRuntimeContextProbeResult
  ): Nullable<SelfIterationEventRecord> {
    if ((isPresent(request.recordEvent) && !request.recordEvent) || !request.runId) {
      return null
    }

    return this.dependencies.selfIterationDomainService.appendEvent({
      runId: request.runId,
      kind: 'trace',
      title: `Runtime context inspected: ${result.source}`,
      summary: [
        `session=${result.sessionId}`,
        `tools=${result.toolCount}`,
        `segments=${result.promptSegmentCount}`,
        `orchestrator=${result.orchestratorMode}`,
      ].join(' / '),
      payload: {
        action: 'inspect-runtime-context',
        delivery: 'external-executed',
        ...{
          taskId: request.taskId,
          workspaceRoot: request.workspaceRoot,
          requestedBy: toNullable(request.requestedBy),
        },
        ...{
          source: result.source,
          executionId: result.executionId,
          sessionId: result.sessionId,
          agentMode: result.agentMode,
          orchestratorMode: result.orchestratorMode,
          orchestratorPhase: result.orchestratorPhase,
        },
        ...{
          promptFeatures: result.promptFeatures,
          enabledToolCategories: result.enabledToolCategories,
          allowedTools: result.allowedTools,
          toolCount: result.toolCount,
          promptSegmentCount: result.promptSegmentCount,
          skippedPromptSegmentCount: result.skippedPromptSegmentCount,
          model: result.model,
          systemPromptPreview: result.systemPromptPreview,
        },
      },
    })
  }

  private recordTakeoverTurnEvent(
    request: SelfIterationSupervisorTakeoverTurnRequest,
    result: SelfIterationSupervisorTakeoverTurnResult
  ): Nullable<SelfIterationEventRecord> {
    if ((isPresent(request.recordEvent) && !request.recordEvent) || !result.runId) {
      return null
    }

    return this.dependencies.selfIterationDomainService.appendEvent({
      runId: result.runId,
      kind: 'trace',
      title: `External AI takeover turn: ${result.intent}`,
      summary: previewText(result.instruction, 240),
      payload: {
        action: 'takeover-turn',
        delivery: 'external-supervisor-control',
        taskId: result.taskId,
        workspaceRoot: result.workspaceRoot,
        requestedBy: result.requestedBy,
        intent: result.intent,
        instructionPreview: previewText(result.instruction, 500),
        observations: result.observations,
        completedActions: result.completedActions,
        source: result.runtimeContext.source,
        executionId: result.runtimeContext.executionId,
        sessionId: result.sessionId,
        agentMode: result.runtimeContext.agentMode,
        orchestratorMode: result.runtimeContext.orchestratorMode,
        orchestratorPhase: result.runtimeContext.orchestratorPhase,
        toolCount: result.runtimeContext.toolCount,
        allowedTools: result.runtimeContext.allowedTools,
        actionRoutes: result.actionRoutes.map((route) => ({
          action: route.action,
          method: route.method,
          path: route.path,
        })),
      },
    })
  }
}

export { SelfIterationToolProbeService }
export type { SelfIterationToolProbeServiceDependencies }
