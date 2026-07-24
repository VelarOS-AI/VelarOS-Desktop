import type { ComputerSidecarManager } from '@velaros/computer-runtime'
import { isEmpty, isPresent, Log, toOptional } from '@velaros/core'
import {
  isProjectWorkspaceRootSource,
  WorkspaceSpaceKind,
} from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'
import type {
  AgentConfig,
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
  BrowserSiteContext,
  ChatWorkspaceCrewDebugSnapshotChangedEvent,
  ToolCategoryId,
} from '@velaros/core/types'

import type { ExecutionEventBus } from '../../kernel/execution/ExecutionEventBus'
import { parseSubAgentToolResult } from '../../sub-agent'
import type {
  AgentRunRecord,
  CrewDebugSnapshot,
  WorkspaceCrewDebugScope,
  WorkspaceCrewPresenceSnapshot,
  WorkspaceEnvelopeResult,
} from '../../workspace-crew'
import { WorkspaceEnvelopeStatus } from '../../workspace-crew'
import { CodingSessionTracker } from '../CodingSessionTracker'
import type { PrimaryAgentProfile } from '../PrimaryAgentProfile'

import type {
  RunnerBrowserRuntime,
  RunnerCodingSessionPolicyBundle,
  RunnerConfigService,
  RunnerKnowledgeDomainService,
  RunnerMemoryDomainService,
  RunnerSubAgentDispatcher,
  RunnerSubAgentOptions,
  RunnerSystemDomainService,
  RunnerToolContext,
  RunnerToolContextBuilder,
  RunnerToolHostSandboxApi,
  RunnerToolWorkspaceSandboxApi,
  RunnerWorkspaceCrewBrowserLeaseCoordinator,
  RunnerWorkspaceCrewBrowserLeaseCoordinatorFactory,
  RunnerWorkspaceCrewBrowserLeaseToolGate,
  RunnerWorkspaceCrewDelegateExecutionInput,
  RunnerWorkspaceCrewRuntime,
  RunnerWorkspaceCrewRuntimeFactory,
  RunnerWorkspaceDomainService,
  RunnerWorkspaceKernelRegistry,
  RunnerWorkspaceRootService,
  RunnerWorkspaceSandbox,
  RunnerWorkspaceSandboxService,
  RunnerWorkspaceWritebackVerify,
} from './host-ports'

interface WorkspaceCrewTurnRuntime {
  runtime: RunnerWorkspaceCrewRuntime
  sourceInstanceId: string
}

interface WorkspaceCrewBridgeArgs {
  abortController: AbortController
  config: AgentConfig
  dispatchConfig: AgentConfig
  disabledToolNames: string[]
  events: ExecutionEventBus
  hostSandbox: RunnerToolHostSandboxApi
  resolution: ReturnType<PrimaryAgentProfile['resolve']>
  thinkingDepth: RunnerConfigService['systemConfig']['thinkingDepth']
}

interface WorkspaceCrewCoordinatorOptions<TToolContext extends RunnerToolContext> {
  contextHelper: RunnerToolContextBuilder<TToolContext>
  subAgentDispatcher: RunnerSubAgentDispatcher<TToolContext>
  memoryDomainService: RunnerMemoryDomainService
  knowledgeDomainService: RunnerKnowledgeDomainService
  systemDomainService: RunnerSystemDomainService
  workspaceRootService: RunnerWorkspaceRootService
  workspaceDomainService: RunnerWorkspaceDomainService
  workspaceKernelRegistry: RunnerWorkspaceKernelRegistry
  workspaceSandboxService: RunnerWorkspaceSandboxService
  browserRuntime: RunnerBrowserRuntime
  onDebugSnapshotChanged: Nullable<(event: ChatWorkspaceCrewDebugSnapshotChangedEvent) => void>
  /** 桌面编码会话策略束，注入基类追踪器（原桌面子类硬编码值）。 */
  codingSessionPolicy: RunnerCodingSessionPolicyBundle
  /** Crew 运行时与浏览器租约工厂：宿主注入具体实现（本体留壳，逐字节等价）。 */
  createWorkspaceCrewRuntime: RunnerWorkspaceCrewRuntimeFactory
  createWorkspaceCrewBrowserLeaseCoordinator: RunnerWorkspaceCrewBrowserLeaseCoordinatorFactory
  /** 以下与主 Agent 流程共享的能力由 AgentRunner 注入，避免两份实现漂移。 */
  resolveComputerRuntime: () => ComputerSidecarManager
  createWorkspaceSandboxApi: (
    sandbox: RunnerWorkspaceSandbox,
    mode: RunnerToolWorkspaceSandboxApi['mode']
  ) => RunnerToolWorkspaceSandboxApi
  writeBackWorkspaceSandbox: (
    sandbox: RunnerWorkspaceSandbox,
    owner: string,
    verify: RunnerWorkspaceWritebackVerify
  ) => Promise<void>
  createWritebackVerifier: (
    codingSession: CodingSessionTracker,
    owner: string
  ) => RunnerWorkspaceWritebackVerify
  query: (task: string, parentCtx: TToolContext, opts?: RunnerSubAgentOptions) => Promise<string>
}

/**
 * Crew 跨工作区代理的主进程协调器。
 *
 * 持有 session 级长生命周期的 Crew Runtime 与浏览器租约仲裁器，把 crew 委托信封
 * 桥接到 SubAgentDispatcher 执行（构建 lane 工具上下文、lane 沙箱与写回门禁）。
 * AgentRunner 的 crew 公开方法均为对本协调器的一行委托。
 */
class WorkspaceCrewCoordinator<TToolContext extends RunnerToolContext> {
  /** session 级长生命周期 Crew Runtime，按 parentCrewSessionId 复用，跨 turn 存活。 */
  private readonly crewRuntimes = new Map<string, RunnerWorkspaceCrewRuntime>()
  /** session 级 Crew browser 资源仲裁器，保护前台 WebView 和后台 CloakBrowser 池。 */
  private readonly crewBrowserLeaseCoordinators = new Map<
    string,
    RunnerWorkspaceCrewBrowserLeaseCoordinator
  >()
  private readonly log = Log.tag('WorkspaceCrewCoordinator')

  constructor(private readonly options: WorkspaceCrewCoordinatorOptions<TToolContext>) {}

  public cancelInstance(
    parentCrewSessionId: string,
    instanceId: string,
    reason = 'Workspace crew instance cancelled.'
  ): WorkspaceEnvelopeResult[] {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return []
    return runtime.cancelInstance(instanceId, reason)
  }

  public retryEnvelope(
    parentCrewSessionId: string,
    envelopeId: string,
    reason = 'Workspace crew envelope retried.'
  ): Promise<WorkspaceEnvelopeResult> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return Promise.resolve(this.createSessionMissingRetryResult(envelopeId))
    return runtime.retryEnvelope(envelopeId, { reason })
  }

  public reconcileSession(
    parentCrewSessionId: string,
    reason = 'Workspace crew session restored.'
  ): AgentRunRecord[] {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return []
    return runtime.reconcileOrphanLanes(parentCrewSessionId, reason)
  }

  public clearSession(
    parentCrewSessionId: string,
    reason = 'Workspace crew session cleared.'
  ): WorkspaceEnvelopeResult[] {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return []
    const results = runtime.registry
      .listInstancesByCrew(parentCrewSessionId)
      .flatMap((instance) => runtime.cancelInstance(instance.instanceId, reason))
    runtime.dispose()
    this.crewRuntimes.delete(parentCrewSessionId)
    this.crewBrowserLeaseCoordinators.delete(parentCrewSessionId)
    return results
  }

  public getPresenceSnapshot(parentCrewSessionId: string): Nullable<WorkspaceCrewPresenceSnapshot> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    return runtime ? runtime.buildPresenceSnapshot(parentCrewSessionId) : null
  }

  public getDebugSnapshot(
    parentCrewSessionId: string,
    selectedScope: WorkspaceCrewDebugScope = { kind: 'crew' }
  ): Nullable<CrewDebugSnapshot> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return null
    const snapshot = runtime.buildDebugSnapshot(parentCrewSessionId, selectedScope)
    const browserLeaseSnapshot = this.crewBrowserLeaseCoordinators
      .get(parentCrewSessionId)
      ?.buildSnapshot()
    if (!browserLeaseSnapshot) return snapshot

    const browserLeases = [
      browserLeaseSnapshot.foregroundLease,
      ...browserLeaseSnapshot.externalLeases,
    ].filter(isPresent)
    const browserYieldRequests = browserLeaseSnapshot.foregroundYieldRequests.map((request) => ({
      ...request,
      kind: 'browser-yield-request',
    }))
    if (isEmpty(browserLeases) && isEmpty(browserYieldRequests)) return snapshot

    return {
      ...snapshot,
      leaseSnapshot: {
        leases: [
          ...snapshot.leaseSnapshot.leases,
          ...browserLeases.map((lease) => ({
            ...lease,
            kind: 'browser',
          })),
          ...browserYieldRequests,
        ],
      },
    }
  }

  /** 校验 Crew 实例所有权后，捕获该后台 browser lane 的非持久化预览帧。 */
  public captureBrowserPreview(
    parentCrewSessionId: string,
    instanceId: string,
    options: { maxWidth?: number; quality?: number } = {}
  ): Promise<BrowserPagePreviewFrame> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    const instance = runtime?.registry.getInstance(instanceId)
    if (
      !instance ||
      instance.parentCrewSessionId !== parentCrewSessionId ||
      getSpaceDescriptor(instance.spaceKind).binding !== 'site'
    ) {
      throw new AppError('NOT_FOUND', '浏览器工作区子 Agent 不可用。')
    }

    const browserContext = this.options.workspaceRootService.getBrowserSiteContext(
      instance.laneSourceSessionId
    )
    if (!browserContext) {
      throw new AppError('NOT_FOUND', '浏览器工作区子 Agent 尚未进入站点。')
    }

    const capturePreviewFrame = this.options.browserRuntime.capturePreviewFrame?.bind(
      this.options.browserRuntime
    )
    if (!capturePreviewFrame) {
      throw new AppError('INTERNAL', '浏览器运行时不支持后台页面预览。')
    }

    return capturePreviewFrame(instance.laneSourceSessionId, browserContext, options)
  }

  /** 校验 lane 所有权后，直接订阅后台浏览器的 CDP screencast 帧。 */
  public async startBrowserPreviewStream(
    parentCrewSessionId: string,
    instanceId: string,
    options: { maxWidth?: number; quality?: number },
    onEvent: (event: BrowserPagePreviewStreamEvent) => void
  ): Promise<() => Promise<void>> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    const instance = runtime?.registry.getInstance(instanceId)
    if (
      !instance ||
      instance.parentCrewSessionId !== parentCrewSessionId ||
      getSpaceDescriptor(instance.spaceKind).binding !== 'site'
    ) {
      throw new AppError('NOT_FOUND', '浏览器工作区子 Agent 不可用。')
    }

    const browserContext = this.options.workspaceRootService.getBrowserSiteContext(
      instance.laneSourceSessionId
    )
    if (!browserContext) {
      throw new AppError('NOT_FOUND', '浏览器工作区子 Agent 尚未进入站点。')
    }

    const startPreviewFrameStream = this.options.browserRuntime.startPreviewFrameStream?.bind(
      this.options.browserRuntime
    )
    const stopPreviewFrameStream = this.options.browserRuntime.stopPreviewFrameStream?.bind(
      this.options.browserRuntime
    )
    if (!startPreviewFrameStream || !stopPreviewFrameStream) {
      throw new AppError('INTERNAL', '浏览器运行时不支持实时画中画。')
    }

    await startPreviewFrameStream(instance.laneSourceSessionId, browserContext, options, onEvent)
    let stopped = false
    return async () => {
      if (stopped) return
      stopped = true
      await stopPreviewFrameStream(instance.laneSourceSessionId)
    }
  }

  /**
   * 为本轮 turn 装配 crew 运行时：仅当会话登记了 ≥2 个 project root 时激活，
   * 幂等登记工作区实例并重绑本轮执行桥。返回 null 表示本轮无 crew 场景。
   */
  public createRuntimeForTurn(
    args: {
      parentCrewSessionId: string
    } & WorkspaceCrewBridgeArgs
  ): Nullable<WorkspaceCrewTurnRuntime> {
    const { parentCrewSessionId, ...bridgeArgs } = args
    const projectRoots = this.options.workspaceRootService
      .listRoots(parentCrewSessionId)
      .filter((root) => isProjectWorkspaceRootSource(root.source))
    if (projectRoots.length < 2) return null

    const activeRootPath = this.options.workspaceRootService.getActiveRootPath(parentCrewSessionId)
    const sourceIndex = projectRoots.findIndex(
      (root) => root.active || root.path === activeRootPath
    )
    if (sourceIndex < 0) return null

    // session 级长生命周期 runtime：信封台账/presence/run 记录必须跨 turn 存活。
    // 每轮只重新绑定本轮 turn 的执行桥并幂等登记实例，不重建 ledger/registry。
    const runtime = this.getOrCreateRuntime(parentCrewSessionId)
    runtime.setExecutionBridge({
      runDelegate: (input) => this.runDelegate(input, bridgeArgs),
    })

    projectRoots.forEach((root, index) => {
      const instanceId = `project-${index + 1}`
      runtime.registerInstance({
        parentCrewSessionId,
        instanceId,
        label: this.createProjectLabel(root.path, instanceId),
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: root.path,
        runKind: index === sourceIndex ? 'principal' : 'background',
        title:
          index === sourceIndex
            ? `Principal workspace ${instanceId}`
            : `Background workspace ${instanceId}`,
      })
    })

    const browserSiteContext =
      this.options.workspaceRootService.getBrowserSiteContext(parentCrewSessionId)
    if (browserSiteContext) {
      runtime.registerInstance({
        parentCrewSessionId,
        instanceId: 'browser-1',
        label: `Browser ${new URL(browserSiteContext.url).hostname}`,
        spaceKind: WorkspaceSpaceKind.Browser,
        workspaceRoot: browserSiteContext.workspaceRoot,
        runKind: 'background',
        title: 'Background browser workspace browser-1',
      })
    }

    return {
      runtime,
      sourceInstanceId: `project-${sourceIndex + 1}`,
    }
  }

  private getOrCreateRuntime(parentCrewSessionId: string): RunnerWorkspaceCrewRuntime {
    const existing = this.crewRuntimes.get(parentCrewSessionId)
    if (existing) return existing
    const created = this.options.createWorkspaceCrewRuntime({
      workspaceRootService: this.options.workspaceRootService,
      onDebugEvent: (event) => this.broadcastDebugSnapshotChanged(event),
    })
    this.crewRuntimes.set(parentCrewSessionId, created)
    return created
  }

  private broadcastDebugSnapshotChanged(event: {
    eventId: string
    parentCrewSessionId: string
    instanceId: string
    runId: Nullable<string>
    envelopeId: Nullable<string>
    sequence: number
    kind: string
  }): void {
    this.options.onDebugSnapshotChanged?.({
      sessionId: event.parentCrewSessionId,
      eventId: event.eventId,
      sequence: event.sequence,
      kind: event.kind,
      instanceId: event.instanceId,
      runId: toOptional(event.runId),
      envelopeId: toOptional(event.envelopeId),
    })
  }

  private getOrCreateBrowserLeaseCoordinator(
    parentCrewSessionId: string
  ): RunnerWorkspaceCrewBrowserLeaseCoordinator {
    const existing = this.crewBrowserLeaseCoordinators.get(parentCrewSessionId)
    if (existing) return existing
    const browserRuntime = this.options.browserRuntime
    const created = this.options.createWorkspaceCrewBrowserLeaseCoordinator({
      activityCoordinator: {
        waitForUserIdle: (sessionId, abortSignal) =>
          browserRuntime.waitForUserActivityIdle?.(sessionId, abortSignal) ??
          Promise.resolve({ waited: false, waitedMs: 0 }),
        withModelAction: (sessionId, action) =>
          browserRuntime.withModelAction
            ? browserRuntime.withModelAction(sessionId, action)
            : action(),
      },
    })
    this.crewBrowserLeaseCoordinators.set(parentCrewSessionId, created)
    return created
  }

  private createBrowserLeaseGate(
    input: RunnerWorkspaceCrewDelegateExecutionInput
  ): RunnerWorkspaceCrewBrowserLeaseToolGate {
    const coordinator = this.getOrCreateBrowserLeaseCoordinator(
      input.targetInstance.parentCrewSessionId
    )
    const background = input.sourceInstance.instanceId !== input.targetInstance.instanceId

    return {
      runPageAction: async <T>({
        browserSessionId,
        browserContext,
        abortSignal,
        needsCookieCapability,
        action,
      }: {
        browserSessionId: string
        browserContext: BrowserSiteContext
        abortSignal: AbortSignal
        needsCookieCapability?: boolean
        action: () => Promise<T>
      }): Promise<T> => {
        const driverKind = background ? 'external' : 'foreground'
        const lease = await coordinator.acquireBrowserLease({
          parentCrewSessionId: input.targetInstance.parentCrewSessionId,
          instanceId: input.targetInstance.instanceId,
          laneSourceSessionId: input.laneSourceSessionId,
          driverKind,
          background,
          waitForUserIdle: !background,
          needsCookieCapability,
          abortSignal,
        })

        try {
          if (driverKind === 'external') {
            const launchBackgroundBrowserPage =
              this.options.browserRuntime.launchBackgroundBrowserPage?.bind(
                this.options.browserRuntime
              )
            if (!launchBackgroundBrowserPage) {
              coordinator.requestForegroundYield({
                parentCrewSessionId: input.targetInstance.parentCrewSessionId,
                instanceId: input.targetInstance.instanceId,
                laneSourceSessionId: input.laneSourceSessionId,
                reason: 'CloakBrowser driver is unavailable for background crew browser lane.',
              })
              throw new AppError(
                'CONFLICT',
                'Crew background browser delegate requires a CloakBrowser driver.'
              )
            }

            await launchBackgroundBrowserPage(browserSessionId, browserContext, {}, abortSignal)
          }

          return await lease.runWithModelAction(action)
        } finally {
          lease.release()
        }
      },
    }
  }

  private async runDelegate(
    input: RunnerWorkspaceCrewDelegateExecutionInput,
    args: WorkspaceCrewBridgeArgs
  ): Promise<WorkspaceEnvelopeResult> {
    // 委托子 agent 的取消信号 = 本轮 turn 被取消 OR 委托自身截止到点。
    // 两者任一触发都 abort 目标子 agent，避免超时后 worker 泄漏到整体执行 deadline。
    const delegateAbortController = new AbortController()
    const abortDelegate = (reason: unknown): void => {
      if (!delegateAbortController.signal.aborted) delegateAbortController.abort(reason)
    }
    if (args.abortController.signal.aborted) abortDelegate(args.abortController.signal.reason)
    else
      args.abortController.signal.addEventListener(
        'abort',
        () => abortDelegate(args.abortController.signal.reason),
        { once: true }
      )
    if (input.abortSignal.aborted) abortDelegate(input.abortSignal.reason)
    else
      input.abortSignal.addEventListener('abort', () => abortDelegate(input.abortSignal.reason), {
        once: true,
      })

    const readonly = input.envelope.constraints.readonly
    const browserTarget = getSpaceDescriptor(input.targetInstance.spaceKind).binding === 'site'
    const enabledToolCategories: ToolCategoryId[] = browserTarget
      ? ['general', 'browser']
      : readonly
        ? ['general', 'workspace-inspect']
        : ['general', 'workspace-inspect', 'workspace-edit', 'workspace-execute']
    const delegateToolCategories: ToolCategoryId[] = browserTarget
      ? ['browser']
      : readonly
        ? ['workspace-inspect']
        : ['workspace-inspect', 'workspace-edit', 'workspace-execute']
    let laneWorkspaceSandbox: Nullable<RunnerWorkspaceSandbox> = null
    if (!readonly) {
      const workspaceRoot = input.workspaceRoot ?? input.targetInstance.root
      if (!workspaceRoot)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Failed,
          summary: 'Crew write delegate target has no workspace root.',
          artifacts: [],
          error: {
            code: 'CREW_WRITE_TARGET_MISSING_ROOT',
            message: 'Crew write delegate target has no workspace root.',
          },
        }
      laneWorkspaceSandbox = await this.options.workspaceSandboxService.createSandbox({
        sourceRoot: workspaceRoot,
        sessionId: input.laneSourceSessionId,
        ownerExecutionId: args.config.execution?.executionId ?? input.laneSourceSessionId,
        ownerAgentId: 'crew-delegate',
        ownerTaskId: input.envelope.envelopeId,
      })
    }
    const laneWorkspaceSandboxApi = laneWorkspaceSandbox
      ? this.options.createWorkspaceSandboxApi(laneWorkspaceSandbox, 'primary')
      : undefined

    const targetCodingSession = new CodingSessionTracker(enabledToolCategories, [], [], undefined, {
      allowedToolCategories: enabledToolCategories,
      memoryAutonomyEnabled: false,
      thinkingDepth: args.thinkingDepth,
      toolSurfaceProfile: args.config.toolSurfaceProfile,
      runProfile: args.config.runProfile,
      activeToolCategories: enabledToolCategories,
      activeWorkspaceSpace: browserTarget ? WorkspaceSpaceKind.Browser : WorkspaceSpaceKind.Project,
      promptFeaturePolicy: this.options.codingSessionPolicy.promptFeaturePolicy,
      toolCategoryToolNames: this.options.codingSessionPolicy.toolCategoryToolNames,
      workspaceKernelExternalTouchCooldownMs:
        this.options.codingSessionPolicy.workspaceKernelExternalTouchCooldownMs,
      normalizeWorkspaceRelativePath: this.options.codingSessionPolicy.normalizeWorkspaceRelativePath,
    })
    const targetConfig: AgentConfig = {
      ...args.config,
      sessionId: input.laneSourceSessionId,
      abortController: delegateAbortController,
      workspaceSandboxEnabled: !readonly,
      promptFeatures: [],
    }
    const targetDispatchConfig: AgentConfig = {
      ...args.dispatchConfig,
      sessionId: input.laneSourceSessionId,
      abortController: delegateAbortController,
      workspaceSandboxEnabled: !readonly,
      promptFeatures: [],
    }
    const targetToolContextRef: { current: Nullable<TToolContext> } = { current: null }
    const targetToolContext = this.options.contextHelper.buildToolContext({
      abortController: delegateAbortController,
      config: targetConfig,
      codingSession: targetCodingSession,
      sessionContext: {
        evidenceLedger: [],
        contextViewActive: false,
      },
      roleState: {
        getAllowedToolNames: () => args.resolution.allowedTools,
        getEnabledToolCategories: () => enabledToolCategories,
        getResolution: () => args.resolution,
      },
      disabledToolNames: args.disabledToolNames,
      memoryDomainService: this.options.memoryDomainService,
      knowledgeDomainService: this.options.knowledgeDomainService,
      systemDomainService: this.options.systemDomainService,
      workspaceRootService: this.options.workspaceRootService,
      workspaceDomainService: this.options.workspaceDomainService,
      workspaceKernelRegistry: this.options.workspaceKernelRegistry,
      hostSandbox: args.hostSandbox,
      workspaceSandbox: laneWorkspaceSandboxApi,
      browserRuntime: this.options.browserRuntime,
      workspaceCrewBrowserLease: browserTarget ? this.createBrowserLeaseGate(input) : undefined,
      computerRuntime: this.options.resolveComputerRuntime(),
      execution: args.config.execution,
      events: args.events,
      query: async (task, opts) => {
        if (!targetToolContextRef.current) {
          throw new AppError('INTERNAL', 'Workspace crew lane context is not ready.')
        }
        return this.options.query(task, targetToolContextRef.current, opts)
      },
    })
    targetToolContextRef.current = targetToolContext
    targetCodingSession.attachToolContext(targetToolContext)

    try {
      const dispatchDelegate = () =>
        this.options.subAgentDispatcher.dispatch({
          input: {
            agentName: 'CrewDelegate',
            subagentType: browserTarget ? 'browser' : readonly ? 'explore' : 'edit',
            toolScope: 'custom',
            toolCategories: delegateToolCategories,
            prompt: this.buildDelegatePrompt(input),
            description: `Crew delegate ${input.envelope.envelopeId}`,
            mode: 'sync',
            readonly,
          },
          parentCtx: targetToolContext,
          events: args.events,
          config: targetDispatchConfig,
        })

      const rawText = await this.options.workspaceRootService.runWithSessionContext(
        input.laneSourceSessionId,
        () =>
          laneWorkspaceSandbox
            ? this.options.workspaceRootService.runWithSandboxRoot(
                input.laneSourceSessionId,
                laneWorkspaceSandbox.root,
                dispatchDelegate
              )
            : dispatchDelegate()
      )

      const result = this.createDelegateResult(input, rawText)
      if (laneWorkspaceSandbox && result.status === WorkspaceEnvelopeStatus.Completed) {
        await this.options.writeBackWorkspaceSandbox(
          laneWorkspaceSandbox,
          'crew delegate',
          this.options.createWritebackVerifier(targetCodingSession, 'crew delegate')
        )
      }
      return result
    } finally {
      if (laneWorkspaceSandbox) {
        try {
          await this.options.workspaceSandboxService.cleanupSandbox(laneWorkspaceSandbox)
        } catch (error) {
          this.log.warn('crew lane workspace sandbox cleanup failed', {
            sessionId: input.laneSourceSessionId,
            sandboxId: laneWorkspaceSandbox.id,
            sandboxRoot: laneWorkspaceSandbox.root,
            sourceRoot: laneWorkspaceSandbox.sourceRoot,
            error,
          })
        }
      }
    }
  }

  private buildDelegatePrompt(input: RunnerWorkspaceCrewDelegateExecutionInput): string {
    const contextRefs = isEmpty(input.envelope.contextRefs)
      ? 'none'
      : input.envelope.contextRefs
          .map((ref) => `- ${ref.kind}:${ref.artifactId} ${ref.label} -> ${ref.ref}`)
          .join('\n')
    const constraints = input.envelope.constraints.readonly
      ? 'Constraints: readonly=true; do not request workspace writes; do not infer or ask for parent transcript.'
      : 'Constraints: readonly=false; write only through workspace-edit tools in the target root; verify before finishing; do not infer or ask for parent transcript.'

    return [
      'Crew workspace delegate envelope.',
      `Envelope: ${input.envelope.envelopeId}`,
      `Correlation: ${input.envelope.correlationId}`,
      `From instance: ${input.sourceInstance.instanceId}`,
      `Target instance: ${input.targetInstance.instanceId}`,
      `Target root: ${input.workspaceRoot ?? 'none'}`,
      constraints,
      `Explicit context refs:\n${contextRefs}`,
      `Task:\n${input.envelope.prompt}`,
    ].join('\n\n')
  }

  private createDelegateResult(
    input: RunnerWorkspaceCrewDelegateExecutionInput,
    rawText: string
  ): WorkspaceEnvelopeResult {
    const parsed = parseSubAgentToolResult(rawText)
    const summary = parsed?.summary ?? rawText.trim()
    const status =
      parsed?.status === 'completed'
        ? WorkspaceEnvelopeStatus.Completed
        : parsed?.status === 'aborted'
          ? WorkspaceEnvelopeStatus.Cancelled
          : WorkspaceEnvelopeStatus.Failed

    return {
      envelopeId: input.envelope.envelopeId,
      correlationId: input.envelope.correlationId,
      status,
      summary,
      artifacts: parsed?.thread_id
        ? [
            {
              artifactId: parsed.thread_id,
              kind: 'worker-thread',
              label: 'Crew delegate worker thread',
              ref: `worker-thread:${input.sourceInstance.parentCrewSessionId}:${parsed.thread_id}`,
            },
          ]
        : [],
      error:
        status === WorkspaceEnvelopeStatus.Completed
          ? undefined
          : {
              code: `SUB_AGENT_${parsed?.status?.toUpperCase() ?? 'FAILED'}`,
              message: summary,
            },
    }
  }

  private createProjectLabel(path: string, fallback: string): string {
    return path.split(/[\\/]/).filter(Boolean).at(-1) ?? fallback
  }

  private createSessionMissingRetryResult(envelopeId: string): WorkspaceEnvelopeResult {
    return {
      envelopeId,
      correlationId: envelopeId,
      status: WorkspaceEnvelopeStatus.Rejected,
      summary: 'Workspace crew session is not active; envelope cannot be retried.',
      artifacts: [],
      error: {
        code: 'workspace-crew-session-missing',
        message: 'Workspace crew session is not active; envelope cannot be retried.',
      },
    }
  }
}

export { WorkspaceCrewCoordinator }
export type { WorkspaceCrewBridgeArgs, WorkspaceCrewCoordinatorOptions, WorkspaceCrewTurnRuntime }
