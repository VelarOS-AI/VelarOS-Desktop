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

class SelfIterationDomainService {
  private readonly targetDiagnosticHelper = new RuntimeTargetDiagnosticHelper()

  constructor(
    private readonly store: SelfIterationRunStore,
    private readonly targetProcessStore: SelfIterationTargetProcessStore,
    private readonly targetInspector: SelfIterationTargetInspector,
    private readonly targetWorkspaceStore: SelfIterationTargetWorkspaceStore
  ) {}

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

  getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    this.assertDevelopmentWorkspace(request.workspaceRoot)
    return this.store.getSnapshot(request)
  }

  appendEvent(input: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    const run = this.requireRun(input.runId)
    this.assertDevelopmentWorkspace(run.workspaceRoot)
    return this.store.appendEvent(input)
  }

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

  async startTarget(
    input: SelfIterationTargetStartRequest
  ): Promise<SelfIterationTargetProcessState> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    const workspace =
      input.useWorktree === false
        ? this.targetWorkspaceStore.createSourceWorkspace(input.workspaceRoot)
        : await this.targetWorkspaceStore.prepare({
            sourceRoot: input.workspaceRoot,
            runId: input.runId ?? null,
            objective: input.objective ?? null,
          })

    return this.targetProcessStore.start(
      input.command?.trim() || this.buildDefaultTargetCommand(),
      workspace.targetRoot,
      workspace
    )
  }

  stopTarget(input: SelfIterationTargetStopRequest): SelfIterationTargetProcessState {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetProcessStore.stop(input.force === true)
  }

  getTargetState(workspaceRoot: string): SelfIterationTargetProcessState {
    this.assertDevelopmentWorkspace(workspaceRoot)
    return this.targetProcessStore.getState()
  }

  diagnoseTarget(input: SelfIterationTargetRequest): SelfIterationTargetDiagnostic {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetDiagnosticHelper.buildTargetDiagnostic(this.targetProcessStore.getState())
  }

  async inspectTarget(
    input: SelfIterationTargetInspectRequest
  ): Promise<SelfIterationTargetRuntimeSnapshot> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetInspector.inspect(this.targetProcessStore.getState(), input)
  }

  async chatWithTarget(input: SelfIterationTargetChatRequest): Promise<SelfIterationTargetChatResult> {
    this.assertDevelopmentWorkspace(input.workspaceRoot)
    return this.targetInspector.chat(this.targetProcessStore.getState(), input)
  }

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
      this.targetProcessStore.stop(true)
    }

    const result = await this.targetWorkspaceStore.promote({
      sourceRoot: input.workspaceRoot,
      workspace,
      runId: input.runId ?? null,
      commitMessage: input.commitMessage ?? null,
    })

    if (input.runId) {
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

  dispose(): void {
    this.targetProcessStore.dispose()
  }

  private requireRun(runId: string): SelfIterationRunRecord {
    const run = this.store.getRun(runId)
    if (!run) {
      throw new AppError('NOT_FOUND', `Self-iteration run not found: ${runId}`)
    }

    return run
  }

  private assertDevelopmentWorkspace(workspaceRoot: string): void {
    if (process.env.NODE_ENV !== 'development') {
      throw new AppError('PERMISSION', 'Self-iteration is only available in development mode.')
    }

    const developmentRoot = resolve(process.cwd())
    const requestedRoot = resolve(workspaceRoot)
    if (requestedRoot !== developmentRoot) {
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
