import { join, resolve } from 'path'
import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromotionResult,
  SelfIterationPromoteTargetRequest,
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
import { RuntimeTargetDiagnosticHelper } from '../runtimeTarget'
import type { SelfIterationRunStore } from '../../storage/selfIteration/SelfIterationRunStore'
import type { SelfIterationTargetInspector } from '../../storage/selfIteration/SelfIterationTargetInspector'
import type { SelfIterationTargetProcessStore } from '../../storage/selfIteration/SelfIterationTargetProcessStore'
import type { SelfIterationTargetWorkspaceStore } from '../../storage/selfIteration/SelfIterationTargetWorkspaceStore'

/**
 * 自迭代领域服务。
 *
 * 负责自迭代 run/event 账本、隔离运行目标启动/检查/对话，以及把目标 worktree 推广回源工作区。
 * 所有入口都会先校验只能在当前 development 工作区执行。
 */
class SelfIterationDomainService {
  /** 运行目标诊断构建器。 */
  private readonly targetDiagnosticHelper = new RuntimeTargetDiagnosticHelper()

  constructor(
    private readonly store: SelfIterationRunStore,
    private readonly targetProcessStore: SelfIterationTargetProcessStore,
    private readonly targetInspector: SelfIterationTargetInspector,
    private readonly targetWorkspaceStore: SelfIterationTargetWorkspaceStore
  ) {}

  /** 创建一次自迭代 run，并记录 created 事件。 */
  createRun(input: SelfIterationCreateRunRequest): SelfIterationRunRecord {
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
  getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    this.assertDevelopmentWorkspace(request.workspaceRoot)
    return this.store.getSnapshot(request)
  }

  /** 追加自迭代事件。 */
  appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentWorkspace(run.workspaceRoot)
    return this.store.appendEvent(input)
  }

  /** 更新 run 状态，并记录状态事件。 */
  updateRun(input: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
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

  /** 启动自迭代运行目标。 */
  async startTarget(
    input: SelfIterationTargetStartRequest
  ): Promise<SelfIterationTargetProcessState> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    const workspace =
      input.useWorktree === false
        ? // source 模式直接运行当前工作区，主要用于手动调试；默认走隔离 worktree。
          this.targetWorkspaceStore.createSourceWorkspace(input.workspaceRoot)
        : await this.targetWorkspaceStore.prepare({
            sourceRoot: input.workspaceRoot,
            sessionId: (input.runId ? this.store.getRun(input.runId)?.sessionId : null) ?? null,
            runId: input.runId ?? null,
            objective: input.objective ?? null,
          })

    return this.targetProcessStore.start(
      // 未指定命令时先构建主应用，再用 Electron 启动目标。
      input.command?.trim() || this.buildDefaultTargetCommand(),
      workspace.targetRoot,
      workspace
    )
  }

  /** 停止运行目标。 */
  stopTarget(input: SelfIterationTargetStopRequest): SelfIterationTargetProcessState {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetProcessStore.stop(input.force === true)
  }

  /** 获取运行目标进程状态。 */
  getTargetState(workspaceRoot: string): SelfIterationTargetProcessState {
    this.assertDevelopmentWorkspace(workspaceRoot)
    return this.targetProcessStore.getState()
  }

  /** 生成运行目标诊断。 */
  diagnoseTarget(input: SelfIterationTargetRequest): SelfIterationTargetDiagnostic {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetDiagnosticHelper.buildTargetDiagnostic(this.targetProcessStore.getState())
  }

  /** 通过远程调试端口采集目标页面快照。 */
  async inspectTarget(
    input: SelfIterationTargetInspectRequest
  ): Promise<SelfIterationTargetRuntimeSnapshot> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetInspector.inspect(this.targetProcessStore.getState(), input)
  }

  /** 通过目标页面注入的 bridge 给运行目标聊天会话发消息。 */
  async chatWithTarget(
    input: SelfIterationTargetChatRequest
  ): Promise<SelfIterationTargetChatResult> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetInspector.chat(this.targetProcessStore.getState(), input)
  }

  /** 将隔离目标分支推广回源工作区。 */
  async promoteTarget(
    input: SelfIterationPromoteTargetRequest
  ): Promise<SelfIterationPromotionResult> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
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
      runId: input.runId ?? null,
      commitMessage: input.commitMessage ?? null,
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
  async initSessionBranch(workspaceRoot: string, sessionId: string): Promise<void> {
    this.assertDevelopmentWorkspace(workspaceRoot)
    await this.targetWorkspaceStore.ensureSessionBranch(workspaceRoot, sessionId)
  }

  /** 查询 session worktree 的存在状态及是否已合并到项目主分支。删除前由前端调用。 */
  async getWorktreeStatus(
    workspaceRoot: string,
    sessionId: string
  ): Promise<{ exists: boolean; merged: boolean }> {
    this.assertDevelopmentWorkspace(workspaceRoot)
    return this.targetWorkspaceStore.getSessionWorktreeStatus(workspaceRoot, sessionId)
  }

  /** 用 git 检查当前目标隔离 worktree 是否仍有待推广变更。 */
  async getTargetWorktreeHasPendingChanges(workspaceRoot: string): Promise<boolean> {
    this.assertDevelopmentWorkspace(workspaceRoot)
    const target = this.targetProcessStore.getState()
    const workspace = target.workspace
    if (!workspace || workspace.mode !== 'worktree') {
      return false
    }

    return this.targetWorkspaceStore.hasPromotionPendingChanges(workspace)
  }

  /** 删除 session worktree 及对应本地分支。force=true 时强制跳过未合并检查。 */
  async deleteSessionWorktree(
    workspaceRoot: string,
    sessionId: string,
    force: boolean
  ): Promise<void> {
    this.assertDevelopmentWorkspace(workspaceRoot)
    await this.targetWorkspaceStore.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }
  /** 销毁自迭代目标进程。 */
  dispose(): void {
    this.targetProcessStore.dispose()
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
    if (process.env.NODE_ENV !== 'development') {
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
