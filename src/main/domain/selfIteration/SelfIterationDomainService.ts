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
  SelfIterationTargetHealth,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationTargetWatchdogReport,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import type { SelfIterationRunStore } from '../../storage/selfIteration/SelfIterationRunStore'
import type { SelfIterationTargetInspector } from '../../storage/selfIteration/SelfIterationTargetInspector'
import type { SelfIterationTargetProcessStore } from '../../storage/selfIteration/SelfIterationTargetProcessStore'
import type { SelfIterationTargetWorkspaceStore } from '../../storage/selfIteration/SelfIterationTargetWorkspaceStore'

const TARGET_TRANSITION_STALE_MS = 45_000
const TARGET_SILENT_STARTUP_WARNING_MS = 90_000

class SelfIterationDomainService {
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
    return this.buildTargetDiagnostic(this.targetProcessStore.getState())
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

  private buildTargetDiagnostic(
    target: SelfIterationTargetProcessState
  ): SelfIterationTargetDiagnostic {
    const health = this.resolveTargetHealth(target)
    const watchdog = this.buildTargetWatchdogReport(target)
    const risks = this.resolveTargetRisks(target, health, watchdog)
    const suggestedNextStep = this.resolveTargetNextStep(target, health, risks)
    const headline = this.resolveTargetHeadline(target, health)

    return {
      generatedAt: Date.now(),
      health,
      watchdog,
      headline,
      target,
      risks,
      suggestedNextStep,
      resumePrompt: this.buildTargetResumePrompt(target, headline, risks, suggestedNextStep),
    }
  }

  private resolveTargetHealth(target: SelfIterationTargetProcessState): SelfIterationTargetHealth {
    switch (target.status) {
      case 'running':
        return target.error ? 'failed' : 'healthy'
      case 'starting':
        return 'starting'
      case 'stopping':
        return 'stopping'
      case 'failed':
        return 'failed'
      case 'exited':
        return target.exitCode === 0 ? 'exited' : 'failed'
      case 'idle':
        return 'idle'
    }
  }

  private resolveTargetHeadline(
    target: SelfIterationTargetProcessState,
    health: SelfIterationTargetHealth
  ): string {
    if (health === 'healthy') {
      return `Runtime target is running${target.pid ? ` with pid ${target.pid}` : ''}.`
    }
    if (health === 'failed') {
      return `Runtime target failed${target.exitCode !== null ? ` with exit code ${target.exitCode}` : ''}.`
    }
    if (health === 'exited') {
      return 'Runtime target exited cleanly.'
    }
    if (health === 'starting') {
      return 'Runtime target is starting.'
    }
    if (health === 'stopping') {
      return 'Runtime target is stopping.'
    }

    return 'Runtime target has not been started.'
  }

  private resolveTargetRisks(
    target: SelfIterationTargetProcessState,
    health: SelfIterationTargetHealth,
    watchdog: SelfIterationTargetWatchdogReport
  ): string[] {
    const risks: string[] = []
    const output = target.recentOutput.toLowerCase()

    if (health === 'idle') {
      risks.push(
        'No isolated branch/worktree runtime target is available for fresh-start verification.'
      )
    }
    if (health === 'failed') {
      risks.push('The target did not stay healthy; inspect the log before making further changes.')
    }
    if (target.error) {
      risks.push(target.error)
    }
    if (output.includes('error') || output.includes('exception') || output.includes('failed')) {
      risks.push('Recent target logs contain failure-looking output.')
    }
    if (target.status === 'running' && !target.recentOutput.trim()) {
      risks.push('The target is running but has not emitted diagnostic output yet.')
    }
    if (target.status === 'running' && !target.remoteDebuggingPort) {
      risks.push('The target is running without a remote debugging port for UI inspection.')
    }
    if (target.workspace?.mode === 'source') {
      risks.push(
        'The runtime target is using the source workspace; create an isolated branch/worktree before making or promoting code changes.'
      )
    }
    if (target.workspace?.dirtySource) {
      risks.push(
        'The source workspace had uncommitted changes when the target branch was prepared.'
      )
    }
    risks.push(...watchdog.issues)

    return [...new Set(risks)]
  }

  private buildTargetWatchdogReport(
    target: SelfIterationTargetProcessState
  ): SelfIterationTargetWatchdogReport {
    const now = Date.now()
    const processAgeMs = target.startedAt ? now - target.startedAt : null
    const idleMs = target.updatedAt ? now - target.updatedAt : processAgeMs
    const issues: string[] = []

    if (target.status === 'idle') {
      return {
        status: 'unavailable',
        headline: 'No runtime target is active.',
        issues: ['No runtime target process has been started for this run.'],
        processAgeMs,
        idleMs,
        canRestart: false,
        generatedAt: now,
      }
    }

    if (
      (target.status === 'starting' || target.status === 'stopping') &&
      processAgeMs !== null &&
      processAgeMs > TARGET_TRANSITION_STALE_MS
    ) {
      issues.push(
        `Runtime target has been ${target.status} for ${Math.round(
          processAgeMs / 1000
        )}s, which exceeds the watchdog threshold.`
      )
    }

    if (
      target.status === 'running' &&
      processAgeMs !== null &&
      processAgeMs > TARGET_SILENT_STARTUP_WARNING_MS &&
      !target.recentOutput.trim()
    ) {
      issues.push('Runtime target is running but has not emitted output for the startup window.')
    }

    if (target.status === 'running' && !target.pid) {
      issues.push('Runtime target is marked running without a process id.')
    }

    if (target.status === 'running' && !target.remoteDebuggingPort) {
      issues.push('Runtime target is running without a remote debugging port.')
    }

    if (target.status === 'failed') {
      issues.push('Runtime target is in a failed state.')
    }

    if (target.status === 'exited' && target.exitCode !== 0) {
      issues.push(
        `Runtime target exited with ${target.exitCode ?? target.signal ?? 'an unknown status'}.`
      )
    }

    const stale = issues.some((issue) => issue.includes('exceeds the watchdog threshold'))
    const hasHardFailure =
      target.status === 'failed' || (target.status === 'exited' && target.exitCode !== 0)
    const status: SelfIterationTargetWatchdogReport['status'] = stale
      ? 'stale'
      : hasHardFailure || issues.length
        ? 'warning'
        : 'ok'

    return {
      status,
      headline:
        status === 'ok'
          ? 'Runtime target watchdog reports no blocking issue.'
          : status === 'stale'
            ? 'Runtime target appears stale and should be restarted.'
            : 'Runtime target watchdog found issues to inspect.',
      issues,
      processAgeMs,
      idleMs,
      canRestart:
        target.status === 'running' ||
        target.status === 'starting' ||
        target.status === 'stopping' ||
        target.status === 'failed',
      generatedAt: now,
    }
  }

  private resolveTargetNextStep(
    target: SelfIterationTargetProcessState,
    health: SelfIterationTargetHealth,
    risks: string[]
  ): string {
    if (health === 'idle') {
      return 'Start the runtime target, wait for it to settle, then inspect logs and UI behavior.'
    }
    if (health === 'failed') {
      return 'Read the recent target log, identify the first actionable error, patch it, and restart the target.'
    }
    if (health === 'healthy' && risks.length) {
      return 'Inspect the warnings in the recent log, then decide whether a targeted fix or smoke test is needed.'
    }
    if (health === 'healthy') {
      return 'Run the intended smoke check against this fresh target and capture any UI/runtime evidence.'
    }
    if (health === 'starting') {
      return 'Wait for the target to finish startup, then refresh diagnostics.'
    }
    if (health === 'stopping') {
      return 'Wait for the process to exit before starting a new target.'
    }

    return 'Start a fresh target if another runtime verification pass is needed.'
  }

  private buildTargetResumePrompt(
    target: SelfIterationTargetProcessState,
    headline: string,
    risks: string[],
    suggestedNextStep: string
  ): string {
    const recentOutput = target.recentOutput.trim().slice(-4_000)

    return [
      '[Runtime Target Diagnostic]',
      headline,
      `Status: ${target.status}`,
      `Command: ${target.command ?? '-'}`,
      `Target workspace: ${target.workspace?.targetRoot ?? target.cwd ?? '-'}`,
      `Target branch: ${target.workspace?.branchName ?? '-'}`,
      `Base branch: ${target.workspace?.baseBranch ?? '-'}`,
      `Base commit: ${target.workspace?.baseCommit ?? '-'}`,
      `Source dirty at target creation: ${target.workspace?.dirtySource ? 'yes' : 'no'}`,
      `PID: ${target.pid ?? '-'}`,
      `Remote debugging port: ${target.remoteDebuggingPort ?? '-'}`,
      `Log path: ${target.logPath ?? '-'}`,
      `Exit: ${target.exitCode ?? target.signal ?? '-'}`,
      `Watchdog: ${this.buildTargetWatchdogReport(target).status}`,
      risks.length ? `Risks:\n${risks.map((risk) => `- ${risk}`).join('\n')}` : 'Risks: none',
      `Suggested next step: ${suggestedNextStep}`,
      recentOutput ? `Recent output:\n${recentOutput}` : 'Recent output: none',
    ].join('\n')
  }
}

export { SelfIterationDomainService }
