import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type {
  AgentRunRecord,
  AgentRunWorkspaceGroup,
  WorkspaceEnvelopeStatusValue,
  WorkspaceInstance,
  WorkspaceInstanceRegistrationInput,
  WorkspaceInstanceStatusValue,
  WorkspaceRunStatusValue,
} from './WorkspaceCrewContracts'
import {
  WorkspaceInstanceStatus as WorkspaceInstanceStatusValues,
  WorkspaceRunStatus,
} from './WorkspaceCrewContracts'

interface WorkspaceInstanceRegistryOptions {
  now?: () => number
}

interface SetWorkspaceInstanceStatusOptions {
  runStatus?: WorkspaceRunStatusValue
}

function mapInstanceStatusToRunStatus(
  status: WorkspaceInstanceStatusValue
): WorkspaceRunStatusValue {
  switch (status) {
    case WorkspaceInstanceStatusValues.Running:
      return WorkspaceRunStatus.Running
    case WorkspaceInstanceStatusValues.Blocked:
      return WorkspaceRunStatus.Blocked
    case WorkspaceInstanceStatusValues.Suspended:
      return WorkspaceRunStatus.Suspended
    case WorkspaceInstanceStatusValues.Ready:
    case WorkspaceInstanceStatusValues.Idle:
      return WorkspaceRunStatus.Idle
  }
}

function createDefaultRunId(instanceId: string): string {
  return `${instanceId}:run`
}

function createTranscriptRef(laneSourceSessionId: string): string {
  return `chat-session:${laneSourceSessionId}`
}

function createDebugRef(laneSourceSessionId: string): string {
  return `chat-debug:${laneSourceSessionId}`
}

class WorkspaceInstanceRegistry {
  private readonly instances = new Map<string, WorkspaceInstance>()
  private readonly runs = new Map<string, AgentRunRecord>()
  private readonly instanceRunIds = new Map<string, string>()
  private readonly now: () => number

  constructor(options: WorkspaceInstanceRegistryOptions = {}) {
    this.now = options.now ?? Date.now
  }

  public registerInstance(input: WorkspaceInstanceRegistrationInput): {
    instance: WorkspaceInstance
    runRecord: AgentRunRecord
  } {
    this.assertLaneIsValid(input)
    const now = this.now()
    const instance: WorkspaceInstance = {
      instanceId: input.instanceId,
      spaceKind: input.spaceKind,
      root: input.root,
      label: input.label,
      parentCrewSessionId: input.parentCrewSessionId,
      laneSourceSessionId: input.laneSourceSessionId,
      status: input.status ?? WorkspaceInstanceStatusValues.Idle,
      createdAt: now,
      updatedAt: now,
    }
    const runRecord: AgentRunRecord = {
      runId: input.runId ?? createDefaultRunId(input.instanceId),
      parentCrewSessionId: input.parentCrewSessionId,
      instanceId: input.instanceId,
      laneSourceSessionId: input.laneSourceSessionId,
      runKind: input.runKind ?? 'background',
      spaceKind: input.spaceKind,
      workspaceRoot: input.root,
      title: input.title ?? input.label,
      runStatus: mapInstanceStatusToRunStatus(instance.status),
      lastEnvelopeStatus: null,
      createdAt: now,
      updatedAt: now,
      transcriptRef: input.transcriptRef ?? createTranscriptRef(input.laneSourceSessionId),
      debugRef: input.debugRef ?? createDebugRef(input.laneSourceSessionId),
      artifactRefs: [...(input.artifactRefs ?? [])],
    }

    this.instances.set(instance.instanceId, instance)
    this.runs.set(runRecord.runId, runRecord)
    this.instanceRunIds.set(instance.instanceId, runRecord.runId)
    return { instance, runRecord }
  }

  public getInstance(instanceId: string): Nullable<WorkspaceInstance> {
    return toNullable(this.instances.get(instanceId))
  }

  public listInstancesByCrew(parentCrewSessionId: string): WorkspaceInstance[] {
    return [...this.instances.values()]
      .filter((instance) => instance.parentCrewSessionId === parentCrewSessionId)
      .toSorted((left, right) => left.createdAt - right.createdAt)
  }

  public setInstanceStatus(
    instanceId: string,
    status: WorkspaceInstanceStatusValue,
    options: SetWorkspaceInstanceStatusOptions = {}
  ): Nullable<WorkspaceInstance> {
    const current = this.instances.get(instanceId)
    if (!current) return null
    const now = this.now()
    const next = { ...current, status, updatedAt: now }
    this.instances.set(instanceId, next)
    const runId = this.instanceRunIds.get(instanceId)
    if (runId) {
      this.patchAgentRun(runId, {
        runStatus: options.runStatus ?? mapInstanceStatusToRunStatus(status),
        updatedAt: now,
      })
    }
    return next
  }

  public updateLastEnvelopeStatus(
    instanceId: string,
    status: WorkspaceEnvelopeStatusValue
  ): Nullable<AgentRunRecord> {
    const runId = this.instanceRunIds.get(instanceId)
    if (!runId) return null
    return this.patchAgentRun(runId, {
      lastEnvelopeStatus: status,
      updatedAt: this.now(),
    })
  }

  public getAgentRun(runId: string): Nullable<AgentRunRecord> {
    return toNullable(this.runs.get(runId))
  }

  public getAgentRunForInstance(instanceId: string): Nullable<AgentRunRecord> {
    const runId = this.instanceRunIds.get(instanceId)
    return runId ? this.getAgentRun(runId) : null
  }

  public listAgentRunsByCrew(parentCrewSessionId: string): AgentRunRecord[] {
    return [...this.runs.values()]
      .filter((run) => run.parentCrewSessionId === parentCrewSessionId)
      .toSorted((left, right) => left.createdAt - right.createdAt)
  }

  public reconcileOrphanLanes(parentCrewSessionId?: string): AgentRunRecord[] {
    const reconciled: AgentRunRecord[] = []
    for (const instance of this.instances.values()) {
      if (parentCrewSessionId && instance.parentCrewSessionId !== parentCrewSessionId) continue
      if (
        instance.status !== WorkspaceInstanceStatusValues.Running &&
        instance.status !== WorkspaceInstanceStatusValues.Blocked
      ) {
        continue
      }

      this.setInstanceStatus(instance.instanceId, WorkspaceInstanceStatusValues.Suspended, {
        runStatus: WorkspaceRunStatus.Interrupted,
      })
      const run = this.getAgentRunForInstance(instance.instanceId)
      if (run) reconciled.push(run)
    }
    return reconciled
  }

  private patchAgentRun(runId: string, patch: Partial<AgentRunRecord>): Nullable<AgentRunRecord> {
    const current = this.runs.get(runId)
    if (!current) return null
    const next = { ...current, ...patch }
    this.runs.set(runId, next)
    return next
  }

  private assertLaneIsValid(input: WorkspaceInstanceRegistrationInput): void {
    if (input.laneSourceSessionId === input.parentCrewSessionId) {
      throw new AppError(
        'VALIDATION',
        'WorkspaceInstance laneSourceSessionId must differ from parentCrewSessionId.'
      )
    }
    for (const instance of this.instances.values()) {
      if (instance.instanceId === input.instanceId) {
        throw new AppError(
          'CONFLICT',
          `WorkspaceInstance ${input.instanceId} is already registered.`
        )
      }
      if (instance.laneSourceSessionId === input.laneSourceSessionId) {
        throw new AppError('CONFLICT', 'WorkspaceInstance laneSourceSessionId must be unique.')
      }
    }
  }
}

function groupAgentRunsByWorkspace(runs: readonly AgentRunRecord[]): AgentRunWorkspaceGroup[] {
  const groups = new Map<string, AgentRunWorkspaceGroup>()
  for (const run of runs) {
    const key = [
      run.parentCrewSessionId,
      run.instanceId,
      run.spaceKind,
      run.workspaceRoot ?? '',
    ].join('\u0000')
    const existing = groups.get(key)
    if (existing) {
      existing.runs.push(run)
      continue
    }
    groups.set(key, {
      parentCrewSessionId: run.parentCrewSessionId,
      instanceId: run.instanceId,
      spaceKind: run.spaceKind,
      workspaceRoot: run.workspaceRoot,
      runs: [run],
    })
  }

  return [...groups.values()].map((group) => ({
    ...group,
    runs: group.runs.toSorted((left, right) => left.createdAt - right.createdAt),
  }))
}

export { groupAgentRunsByWorkspace, WorkspaceInstanceRegistry }
export type { SetWorkspaceInstanceStatusOptions, WorkspaceInstanceRegistryOptions }
