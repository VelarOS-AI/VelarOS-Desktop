import type {
  WorkspaceArtifactHandle,
  WorkspaceEnvelopePriority,
  WorkspaceEnvelopeResult,
  WorkspaceEnvelopeVerb,
  WorkspaceInstance,
} from '@velaros/agent-runtime'

interface WorkspaceCrewEnvelopeRequest {
  targetInstanceId: string
  verb: WorkspaceEnvelopeVerb
  prompt: string
  readonly: boolean
  priority?: WorkspaceEnvelopePriority
  deadlineMs: number
  idempotencyKey: string
  contextRefs: WorkspaceArtifactHandle[]
}

type WorkspaceCrewDelegateRequest = WorkspaceCrewEnvelopeRequest & {
  verb: Extract<WorkspaceEnvelopeVerb, 'delegate'>
}

interface WorkspaceCrewToolContext {
  isPrincipal: () => boolean
  listInstances: () => WorkspaceInstance[]
  submit: (input: WorkspaceCrewEnvelopeRequest) => Promise<WorkspaceEnvelopeResult>
  delegate: (input: WorkspaceCrewDelegateRequest) => Promise<WorkspaceEnvelopeResult>
}

export type { WorkspaceCrewDelegateRequest, WorkspaceCrewEnvelopeRequest, WorkspaceCrewToolContext }
