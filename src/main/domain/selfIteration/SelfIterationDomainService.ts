import { join, resolve } from 'path'
import { AppError } from '@shared/error'
import type {
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetHealth,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationUpdateRunRequest,
} from '@shared/types'
import type { SelfIterationRunStore } from '../../storage/selfIteration/SelfIterationRunStore'
import type { SelfIterationTargetInspector } from '../../storage/selfIteration/SelfIterationTargetInspector'
import type { SelfIterationTargetProcessStore } from '../../storage/selfIteration/SelfIterationTargetProcessStore'

class SelfIterationDomainService {
  constructor(
    private readonly store: SelfIterationRunStore,
    private readonly targetProcessStore: SelfIterationTargetProcessStore,
    private readonly targetInspector: SelfIterationTargetInspector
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
    return this.targetProcessStore.start(
      input.command?.trim() || this.buildDefaultTargetCommand(),
      input.workspaceRoot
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
      process.platform === 'win32' ? 'electron.cmd' : 'electron'
    )

    return `bun run build && ${JSON.stringify(electronBinary)} .`
  }

  private buildTargetDiagnostic(
    target: SelfIterationTargetProcessState
  ): SelfIterationTargetDiagnostic {
    const health = this.resolveTargetHealth(target)
    const risks = this.resolveTargetRisks(target, health)
    const suggestedNextStep = this.resolveTargetNextStep(target, health, risks)
    const headline = this.resolveTargetHeadline(target, health)

    return {
      generatedAt: Date.now(),
      health,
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
    health: SelfIterationTargetHealth
  ): string[] {
    const risks: string[] = []
    const output = target.recentOutput.toLowerCase()

    if (health === 'idle') {
      risks.push('No isolated runtime target is available for fresh-start verification.')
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

    return [...new Set(risks)]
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
      `PID: ${target.pid ?? '-'}`,
      `Remote debugging port: ${target.remoteDebuggingPort ?? '-'}`,
      `Log path: ${target.logPath ?? '-'}`,
      `Exit: ${target.exitCode ?? target.signal ?? '-'}`,
      risks.length ? `Risks:\n${risks.map((risk) => `- ${risk}`).join('\n')}` : 'Risks: none',
      `Suggested next step: ${suggestedNextStep}`,
      recentOutput ? `Recent output:\n${recentOutput}` : 'Recent output: none',
    ].join('\n')
  }
}

export { SelfIterationDomainService }
