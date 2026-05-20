import {
  AgentPermissionPolicy,
  DefaultEnabledToolCategories,
  type SoloProfile,
  WorkspaceBundleMemberIds,
} from '@velaros/agent-runtime'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import {
  getToolCategoriesForPromptFeatures,
  normalizePromptFeatures,
} from '@shared/constants/promptFeatures'
import { AppError } from '@shared/error'
import type {
  ChatPromptFeatureId,
  SelfIterationEventRecord,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationToolProbeResult,
  SessionPermissionApprovalMode,
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
  ToolExecutionApi,
  ToolPermission,
} from '@shared/types'

import { CodingSessionTracker } from '../agent/CodingSessionTracker'
import type { ToolContextBuilder } from '../agent/context/ToolContext'
import { OrchestratorReplayAudit } from '../agent/OrchestratorReplay'
import type { ConfigService } from '../config/Service'
import type { SelfIterationDomainService } from './Domain'
import type { SystemDomainService } from '../system/domain/Service'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolBrowserRuntimeApi } from '../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'

import { resolvePluginPromptFeaturesForProfile } from './PluginProfileConfig'

interface SelfIterationToolProbeServiceDependencies {
  contextHelper: ToolContextBuilder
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
const DangerousShellPattern =
  /(?:^|[\s;&|])(?:rm\s+-rf|git\s+(?:reset|clean|checkout)\b|sudo\b|chmod\b|chown\b|mkfs\b|dd\b|kill(?:all)?\b|find\b[^;&|]*\s-delete\b)/

function nowIso(): string {
  return new Date().toISOString()
}

function previewOutput(output: unknown): Nullable<string> {
  if (!isPresent(output)) {
    return null
  }

  const raw = isString(output)
    ? output
    : JSON.stringify(output, null, 2)
  const text = raw.trim()
  if (text.isEmpty) {
    return null
  }

  return text.length > OutputPreviewMaxChars
    ? `${text.slice(0, OutputPreviewMaxChars)}\n...[truncated]`
    : text
}

function normalizeProbeArgs(value: LooseOptional<Record<string, unknown>>): Record<string, unknown> {
  return isPlainObject(value) ? value : {}
}

function resolvePermissionApprovalMode(
  request: SelfIterationSupervisorProbeToolRequest
): SessionPermissionApprovalMode {
  return request.permissionProfile?.approvalMode === 'full-access' ? 'full-access' : 'low-risk'
}

function isHighRiskCapability(capabilities: LooseOptional<ToolCapabilitySchema>): boolean {
  if (!capabilities) {
    return false
  }

  if (
    capabilities.process?.execution === 'dangerous' ||
    capabilities.filesystem?.write === 'any'
  ) {
    return true
  }

  return (capabilities.writeScopes ?? []).some((scope) => HighRiskWriteScopes.has(scope))
}

function isDangerousShellProbe(toolName: string, args: Record<string, unknown>): boolean {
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
  if (status === 'passed') {
    return [
      `外部 AI 可以把 ${toolName} 标记为当前会话配置下可用，并继续用同一参数面排查内部 AI 的执行链路。`,
      '如需验证插件能力，请换用对应 pluginProfile 后再次 probe，而不是只看静态工具清单。',
    ]
  }

  if (status === 'blocked') {
    return [
      '先确认本次 probe 是否确实需要高风险能力；需要时显式传入 full-access 权限配置和 allowHighRisk。',
      `修复内部 AI 前，外部 AI 应先把 ${toolName} 的可见性、插件配置或权限边界调整到可执行状态。`,
    ]
  }

  return [
    `根据 ${toolName} 的真实错误修复工具参数、插件上下文或底层实现，再重新运行同一 probe。`,
    error
      ? `当前失败原因：${error}`
      : '当前失败没有返回可读错误，请查看主进程日志或工具输出预览。',
  ]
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
      const visible = toolContextBundle.toolContext
        .listTools('enabled')
        .some((tool) => tool.name === request.toolName)
      const risk = this.assessRisk(request.toolName, args, descriptor?.capabilities, permissions, categoryId)
      const preflightError = this.resolvePreflightError({
        toolName: request.toolName,
        descriptorFound: Boolean(descriptor),
        visible,
        risk,
        allowHighRisk,
      })

      const executionResult = preflightError
        ? { ok: false as const, error: preflightError }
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
      const output = executionResult.ok ? executionResult.output : null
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
        availableToolCount: toolContextBundle.availableToolCount,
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

  private resolvePromptFeatures(
    request: SelfIterationSupervisorProbeToolRequest
  ): ChatPromptFeatureId[] {
    return normalizePromptFeatures(
      resolvePluginPromptFeaturesForProfile(request.workspaceRoot, request.pluginProfile)
    )
  }

  private buildToolContextBundle(
    request: SelfIterationSupervisorProbeToolRequest,
    sessionId: string,
    promptFeatures: ChatPromptFeatureId[]
  ): {
    availableToolCount: number
    enabledToolCategories: ToolCategoryId[]
    toolContext: ReturnType<ToolContextBuilder['buildToolContext']>
  } {
    const systemConfig = this.dependencies.configService.systemConfig
    const chatConfig = this.dependencies.configService.chatConfig
    const hasProjectWorkspace =
      this.dependencies.workspaceRootService.hasActiveProjectRoot(sessionId) &&
      !this.dependencies.workspaceRootService.isBrowserModeActive(sessionId)
    const initialToolCategories = [
      ...new Set<ToolCategoryId>([
        ...DefaultEnabledToolCategories,
        ...(hasProjectWorkspace ? WorkspaceBundleMemberIds : []),
        ...(systemConfig.memory.autoMemoryEnabled ? (['memory'] as const) : []),
        ...getToolCategoriesForPromptFeatures(promptFeatures),
      ]),
    ]
    const codingSession = new CodingSessionTracker(
      initialToolCategories,
      promptFeatures,
      initialToolCategories,
      undefined,
      {
        memoryAutonomyEnabled: systemConfig.memory.autoMemoryEnabled,
        thinkingDepth: request.executionProfile?.thinkingDepth ?? systemConfig.thinkingDepth,
      }
    )
    const resolution = this.dependencies.soloModeProfile.resolve({
      browserModeActive: this.dependencies.workspaceRootService.isBrowserModeActive(sessionId),
      knownToolNames: this.dependencies.toolRegistry.names,
      hasWorkspaceRoot: hasProjectWorkspace,
      selectedSkillIds: [],
    })
    const abortController = new AbortController()
    const provider = request.executionProfile?.providerId ?? chatConfig.provider
    const model = request.executionProfile?.modelId ?? chatConfig.model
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
        apiKey: chatConfig.apiKey,
        baseURL: chatConfig.baseURL,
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
      query: async () => {
        throw new AppError('VALIDATION', 'Tool probe 不支持通过 ctx.query 拉起子代理。')
      },
    })
    codingSession.attachToolContext(toolContext)

    return {
      availableToolCount: toolContext.listTools('enabled').length,
      enabledToolCategories: toolContext.getEnabledToolCategories(),
      toolContext,
    }
  }

  private shouldAllowHighRisk(request: SelfIterationSupervisorProbeToolRequest): boolean {
    return (
      request.permissionProfile?.approvalMode === 'full-access' &&
      (Boolean(request.allowHighRisk) || Boolean(request.permissionProfile.allowHighRiskTools))
    )
  }

  private assessRisk(
    toolName: string,
    args: Record<string, unknown>,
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

  private buildProbeExecutionApi(request: SelfIterationSupervisorProbeToolRequest): ToolExecutionApi {
    const allowHighRisk = this.shouldAllowHighRisk(request)
    const approve = (options?: ToolConfirmationDecisionOptions): boolean =>
      options?.approvalRisk !== 'high' || allowHighRisk

    return {
      executionId: `tool-probe:${request.taskId}:${request.toolName}`,
      awaitConfirmation: async (message, _abortSignal, options) => {
        if (!approve(options)) {
          throw new AppError(
            'PERMISSION',
            `Tool probe blocked confirmation: ${message}`
          )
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
      createTask: () => null,
      startTask: () => {},
      completeTask: () => {},
      failTask: () => {},
      getCurrentTaskId: () => null,
      getCurrentTask: () => null,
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
      kind: result.status === 'passed' ? 'verification' : result.status === 'blocked' ? 'status' : 'error',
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
}

export { SelfIterationToolProbeService }
export type { SelfIterationToolProbeServiceDependencies }
