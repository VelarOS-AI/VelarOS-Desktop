import { join, resolve } from 'node:path'

import type { SelfIterationTargetInspector } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'
import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAbortRunTargetResult,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { env } from '../env/schema'

import type { SelfIterationRunStore } from './RunStore'
import { RuntimeDiagnosticHelper } from './RuntimeDiagnostic'
import type { TargetProcessStore } from './TargetProcess'
import type { TargetWorkspaceStore } from './TargetWorkspace'

const IDLE_SELF_ITERATION_TARGET_STATE: SelfIterationTargetProcessState = {
  status: 'idle',
  command: null,
  cwd: null,
  workspace: null,
  pid: null,
  remoteDebuggingPort: null,
  startedAt: null,
  updatedAt: null,
  exitedAt: null,
  exitCode: null,
  signal: null,
  logPath: null,
  recentOutput: '',
  error: null,
}

/**
 * 自迭代领域服务。
 *
 * 负责自迭代 run/event 账本、隔离运行目标启动/检查/对话，以及把目标 worktree 推广回源工作区。
 * 所有入口都会先校验只能在当前 development 工作区执行。
 */
class SelfIterationDomainService {
  /** 运行目标诊断构建器。 */
  private readonly targetDiagnosticHelper = new RuntimeDiagnosticHelper()

  /**
   * 最后一个成功持有存活分身进程的 chat session。
   * 仅进程存活时有意义；未显式传入 chatSessionId 的旧客户端仍为全局语义。
   */
  private targetOwnerChatSessionId: Nullable<string> = null

  constructor(
    private readonly store: SelfIterationRunStore,
    private readonly targetProcessStore: TargetProcessStore,
    private readonly targetInspector: SelfIterationTargetInspector,
    private readonly targetWorkspaceStore: TargetWorkspaceStore
  ) {}

  /** 创建一次自迭代 run，并记录 created 事件。 */
  public createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    const run = this.store.createRun({
      ...input,
      objective: input.objective.trim() || 'Self-iteration pass',
    })
    this.store.appendEvent({
      runId: run.id,
      kind: 'created',
      title: 'Run created',
      summary: run.objective,
      payload: {
        sessionId: run.sessionId,
        workspaceRoot: run.workspaceRoot,
      },
    })
    return this.store.getRun(run.id) ?? run
  }

  /** 获取当前会话/工作区的自迭代快照。 */
  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    this.assertDevelopmentWorkspace(request.workspaceRoot)
    return this.store.getSnapshot(request)
  }

  /** 追加自迭代事件。 */
  public appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentWorkspace(run.workspaceRoot)
    return this.store.appendEvent(input)
  }

  /** 更新 run 状态，并记录状态事件。 */
  public updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentWorkspace(run.workspaceRoot)
    const updated = this.store.updateRun(input)
    this.store.appendEvent({
      runId: updated.id,
      kind: 'status',
      title: 'Run updated',
      summary: `${updated.status} / ${updated.phase}`,
      payload: {
        status: updated.status,
        phase: updated.phase,
        currentStep: updated.currentStep,
      },
    })
    return updated
  }

  /** 外部控制面安全中止 run；可选停止该 run 所属会话的运行目标。 */
  public abortRun(input: SelfIterationAbortRunRequest): SelfIterationAbortRunResult {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    if (resolve(input.workspaceRoot) !== resolve(run.workspaceRoot)) {
      throw new AppError('VALIDATION', 'Abort request workspace does not match the run workspace.')
    }

    const trimmedReason =
      typeof input.reason === 'string' ? input.reason.trim() : input.reason ?? ''
    const reason = trimmedReason || 'Run aborted by external control request.'
    const rawRequestedBy =
      typeof input.requestedBy === 'string'
        ? input.requestedBy.trim()
        : input.requestedBy
    const requestedBy =
      typeof rawRequestedBy === 'string' && rawRequestedBy.length === 0
        ? null
        : toNullable(rawRequestedBy)

    if (this.isTerminalRunStatus(run.status)) {
      return {
        schemaVersion: 1,
        kind: 'velaros.selfIterationRunAbortResult',
        generatedAt: new Date().toISOString(),
        aborted: false,
        run,
        event: null,
        targetStop: {
          requested: !!input.stopTarget,
          attempted: false,
          stopped: false,
          before: null,
          after: null,
          skippedReason: 'Run was already terminal; target stop was not attempted.',
          error: null,
        },
        nextActions: [
          'Run was already terminal; use selfIteration.getSelfIterationRunEventTail to inspect its final events.',
        ],
      }
    }

    const targetStop = this.maybeStopTargetForAbort(input, run)
    const updated = this.store.updateRun({
      runId: run.id,
      status: 'aborted',
      phase: 'paused',
      currentStep: reason,
      continuationBrief: `Aborted: ${reason}`,
    })
    const event = this.store.appendEvent({
      runId: run.id,
      kind: 'abort',
      title: 'Run aborted',
      summary: reason,
      payload: {
        requestedBy,
        stopTarget: !!input.stopTarget,
        forceTarget: !!input.forceTarget,
        targetStop,
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationRunAbortResult',
      generatedAt: new Date().toISOString(),
      aborted: true,
      run: updated,
      event,
      targetStop,
      nextActions: [
        'Poll selfIteration.getSelfIterationRunEventTail with the returned run id to observe any remaining events.',
        'Inspect targetStop before retrying or starting another internal AI task.',
      ],
    }
  }

  /** 启动自迭代运行目标。 */
  public async startTarget(
    input: SelfIterationTargetStartRequest
  ): Promise<SelfIterationTargetProcessState> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    this.reconcileTargetOwnership()

    const incomingOwner = this.resolveIncomingOwnerSessionId(input)
    this.assertTargetSlotAllowsIncomingOwner(incomingOwner)

    const resolvedWorkspaceSessionId = toNullable(
      incomingOwner ?? (input.runId ? this.store.getRun(input.runId)?.sessionId : null)
    )

    const workspace =
      Object.is(input.useWorktree, false)
        ? // source 模式直接运行当前工作区，主要用于手动调试；默认走隔离 worktree。
          this.targetWorkspaceStore.createSourceWorkspace(input.workspaceRoot)
        : await this.targetWorkspaceStore.prepare({
            sourceRoot: input.workspaceRoot,
            sessionId: resolvedWorkspaceSessionId,
            runId: toNullable(input.runId),
            objective: toNullable(input.objective),
          })

    const nextState = await this.targetProcessStore.start(
      // 未指定命令时先构建主应用，再用 Electron 启动目标。
      input.command?.trim() || this.buildDefaultTargetCommand(),
      workspace.targetRoot,
      workspace
    )

    if (!this.isTerminalSelfIterationTargetStatus(nextState.status)) {
      this.targetOwnerChatSessionId = toNullable(incomingOwner)
    }

    return nextState
  }

  /** 停止运行目标。 */
  public stopTarget(input: SelfIterationTargetStopRequest): SelfIterationTargetProcessState {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    this.assertForeignViewerBlocked(input)
    const next = this.targetProcessStore.stop(!!input.force)
    this.reconcileTargetOwnership()
    return next
  }

  /** 获取运行目标进程状态。 */
  public getTargetState(request: SelfIterationTargetRequest): SelfIterationTargetProcessState {
    this.assertDevelopmentWorkspace(request.workspaceRoot)
    this.reconcileTargetOwnership()
    const raw = this.targetProcessStore.getState()
    return this.maskTargetForViewer(raw, toNullable(request.chatSessionId))
  }

  /** 生成运行目标诊断。 */
  public diagnoseTarget(input: SelfIterationTargetRequest): SelfIterationTargetDiagnostic {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    this.reconcileTargetOwnership()
    const masked = this.maskTargetForViewer(this.targetProcessStore.getState(), toNullable(input.chatSessionId))
    return this.targetDiagnosticHelper.buildTargetDiagnostic(masked)
  }

  /** 通过远程调试端口采集目标页面快照。 */
  public async inspectTarget(
    input: SelfIterationTargetInspectRequest
  ): Promise<SelfIterationTargetRuntimeSnapshot> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    this.assertForeignViewerBlocked(input)
    return this.targetInspector.inspect(this.targetProcessStore.getState(), input)
  }

  /** 通过目标页面注入的 bridge 给运行目标聊天会话发消息。 */
  public async chatWithTarget(
    input: SelfIterationTargetChatRequest
  ): Promise<SelfIterationTargetChatResult> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    this.assertForeignViewerBlocked(input)
    return this.targetInspector.chat(this.targetProcessStore.getState(), input)
  }

  /** 将隔离目标分支推广回源工作区。 */
  public async promoteTarget(
    input: SelfIterationPromoteTargetRequest
  ): Promise<SelfIterationPromotionResult> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    this.assertForeignViewerBlocked(input)
    const target = this.targetProcessStore.getState()
    const workspace = target.workspace
    if (!workspace) {
      throw new AppError(
        'VALIDATION',
        'No self-iteration target workspace is available to promote.'
      )
    }

    if (
      target.status === 'running' ||
      target.status === 'starting' ||
      target.status === 'stopping'
    ) {
      // 推广前先强制停止目标，避免文件仍被运行进程占用或继续写入。
      this.targetProcessStore.stop(true)
    }

    const result = await this.targetWorkspaceStore.promote({
      sourceRoot: input.workspaceRoot,
      workspace,
      runId: toNullable(input.runId),
      commitMessage: toNullable(input.commitMessage),
    })

    if (input.runId) {
      // 推广成功后把结果写入账本，方便后续恢复时看到分支和 commit。
      this.store.appendEvent({
        runId: input.runId,
        kind: 'note',
        title: 'Target branch promoted',
        summary: `${result.branchName} -> ${result.sourceBranch ?? 'current branch'}`,
        payload: { ...result },
      })
    }

    return result
  }


  /**
   * 确保 session 主线分支和 worktree 已初始化。
   * 由用户发第一条消息时在后台异步调用，不阻塞响应。
   */
  public async initSessionBranch(workspaceRoot: string, sessionId: string): Promise<void> {
    this.assertDevelopmentWorkspace(workspaceRoot)
    await this.targetWorkspaceStore.ensureSessionBranch(workspaceRoot, sessionId)
  }

  /** 查询 session worktree 的存在状态及是否已合并到项目主分支。删除前由前端调用。 */
  public async getWorktreeStatus(
    workspaceRoot: string,
    sessionId: string
  ): Promise<{ exists: boolean; merged: boolean }> {
    this.assertDevelopmentWorkspace(workspaceRoot)
    return this.targetWorkspaceStore.getSessionWorktreeStatus(workspaceRoot, sessionId)
  }

  /** 用 git 检查当前目标隔离 worktree 是否仍有待推广变更。 */
  public async getTargetWorktreeHasPendingChanges(request: SelfIterationTargetRequest): Promise<boolean> {
    this.assertDevelopmentWorkspace(request.workspaceRoot)
    this.reconcileTargetOwnership()
    const target = this.maskTargetForViewer(this.targetProcessStore.getState(), toNullable(request.chatSessionId))
    const workspace = target.workspace
    if (!workspace || workspace.mode !== 'worktree') {
      return false
    }

    return this.targetWorkspaceStore.hasPromotionPendingChanges(workspace)
  }

  /** 删除 session worktree 及对应本地分支。force=true 时强制跳过未合并检查。 */
  public async deleteSessionWorktree(
    workspaceRoot: string,
    sessionId: string,
    force: boolean
  ): Promise<void> {
    this.assertDevelopmentWorkspace(workspaceRoot)
    await this.targetWorkspaceStore.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }
  /** 销毁自迭代目标进程。 */
  public dispose(): void {
    this.targetOwnerChatSessionId = null
    this.targetProcessStore.dispose()
  }

  private isTerminalSelfIterationTargetStatus(
    status: SelfIterationTargetProcessState['status']
  ): boolean {
    return status === 'idle' || status === 'exited' || status === 'failed'
  }

  private isTerminalRunStatus(status: SelfIterationRunRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }

  private maybeStopTargetForAbort(
    input: SelfIterationAbortRunRequest,
    run: SelfIterationRunRecord
  ): SelfIterationAbortRunTargetResult {
    if (!input.stopTarget) {
      return {
        requested: false,
        attempted: false,
        stopped: false,
        before: null,
        after: null,
        skippedReason: 'Target stop was not requested.',
        error: null,
      }
    }

    this.reconcileTargetOwnership()
    const before = this.targetProcessStore.getState()
    if (this.isTerminalSelfIterationTargetStatus(before.status)) {
      return {
        requested: true,
        attempted: false,
        stopped: false,
        before,
        after: before,
        skippedReason: 'No live self-iteration target is running.',
        error: null,
      }
    }

    try {
      const after = this.stopTarget({
        workspaceRoot: run.workspaceRoot,
        chatSessionId: run.sessionId,
        force: !!input.forceTarget,
      })
      return {
        requested: true,
        attempted: true,
        stopped: true,
        before,
        after,
        skippedReason: null,
        error: null,
      }
    } catch (error) {
      if (error instanceof AppError && error.code === 'PERMISSION') {
        return {
          requested: true,
          attempted: false,
          stopped: false,
          before,
          after: before,
          skippedReason: error.message,
          error: null,
        }
      }

      throw error
    }
  }

  /** 进程已结束时丢弃归属会话，避免下一次 idle 状态误绑定旧 session。 */
  private reconcileTargetOwnership(): void {
    const raw = this.targetProcessStore.getState()
    if (this.isTerminalSelfIterationTargetStatus(raw.status)) {
      this.targetOwnerChatSessionId = null
    }
  }

  private resolveIncomingOwnerSessionId(input: SelfIterationTargetStartRequest): Nullable<string> {
    const fromChat =
      typeof input.chatSessionId === 'string' ? input.chatSessionId.trim() : input.chatSessionId ?? ''
    if (fromChat) {
      return fromChat
    }

    if (input.runId) {
      return toNullable(this.store.getRun(input.runId)?.sessionId)
    }

    return null
  }

  /**
   * 阻止其它会话启动第二个存活分身；旧客户端不传 chatSessionId 时不做强校验。
   */
  private assertTargetSlotAllowsIncomingOwner(incomingOwner: Nullable<string>): void {
    const raw = this.targetProcessStore.getState()
    if (this.isTerminalSelfIterationTargetStatus(raw.status)) {
      return
    }

    const ownerId = this.targetOwnerChatSessionId

    if (incomingOwner && ownerId && incomingOwner !== ownerId) {
      throw new AppError(
        'VALIDATION',
        'Self-iteration runtime target is already running for another chat session.'
      )
    }
  }

  /** 非所属会话只能看到 idle，防止 Dev Console UI 串会话。 */
  private maskTargetForViewer(
    raw: SelfIterationTargetProcessState,
    viewerChatSessionId: LooseOptional<string>
  ): SelfIterationTargetProcessState {
    const viewerId =
      typeof viewerChatSessionId === 'string' ? viewerChatSessionId.trim() : viewerChatSessionId ?? ''
    const ownerId = this.targetOwnerChatSessionId

    if (
      viewerId &&
      ownerId &&
      viewerId !== ownerId &&
      !this.isTerminalSelfIterationTargetStatus(raw.status)
    ) {
      return { ...IDLE_SELF_ITERATION_TARGET_STATE }
    }

    return raw
  }

  /** 变异类操作禁止跨会话误触他人分身。 */
  private assertForeignViewerBlocked(request: SelfIterationTargetRequest): void {
    this.reconcileTargetOwnership()

    const viewerId =
      typeof request.chatSessionId === 'string'
        ? request.chatSessionId.trim()
        : request.chatSessionId ?? ''

    if (!viewerId) {
      return
    }

    const raw = this.targetProcessStore.getState()

    if (this.isTerminalSelfIterationTargetStatus(raw.status)) {
      return
    }

    const ownerId = this.targetOwnerChatSessionId

    if (ownerId && viewerId !== ownerId) {
      throw new AppError(
        'PERMISSION',
        'Self-iteration runtime target is bound to another chat session.'
      )
    }
  }

  /** 读取 run，不存在则抛 NOT_FOUND。 */
  private requireRun(runId: string): SelfIterationRunRecord {
    const run = this.store.getRun(runId)
    if (!run) {
      throw new AppError('NOT_FOUND', `Self-iteration run not found: ${runId}`)
    }

    return run
  }

  /** 限制自迭代只能在开发模式的当前工作区执行。 */
  private assertDevelopmentWorkspace(workspaceRoot: string): void {
    if (env.NODE_ENV !== 'development') {
      throw new AppError('PERMISSION', 'Self-iteration is only available in development mode.')
    }

    const developmentRoot = resolve(process.cwd())
    const requestedRoot = resolve(workspaceRoot)
    if (requestedRoot !== developmentRoot) {
      // 自迭代有创建分支、运行目标、推广代码的能力，必须锁在当前开发工作区。
      throw new AppError(
        'PERMISSION',
        'Self-iteration is locked to the current development workspace.',
        undefined,
        {
          developmentRoot,
          requestedRoot,
        }
      )
    }
  }

  /** 默认运行目标命令：构建后启动 Electron 应用。 */
  private buildDefaultTargetCommand(): string {
    const electronBinary = join(
      process.cwd(),
      'node_modules',
      '.bin',
      platformCompatibility.getElectronExecutableName()
    )

    return `bun run build && ${JSON.stringify(electronBinary)} .`
  }
}

export { SelfIterationDomainService }
