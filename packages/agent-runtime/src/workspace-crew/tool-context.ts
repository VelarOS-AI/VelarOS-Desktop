// Crew Runtime 暴露给工具上下文的委派端口：principal/main agent 据此跨 workspace 派发 envelope。
// 与信封类型同域（workspace-crew），tool-library 的 KernelToolContext.workspaceCrew 引用本契约。

import type {
  WorkspaceArtifactHandle,
  WorkspaceEnvelopePriority,
  WorkspaceEnvelopeResult,
  WorkspaceEnvelopeVerb,
  WorkspaceInstance,
} from './types'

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
