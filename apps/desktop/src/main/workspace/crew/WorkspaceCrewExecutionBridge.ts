import type {
  WorkspaceEnvelope,
  WorkspaceEnvelopeResult,
  WorkspaceInstance,
} from '@velaros-ai/agent-runtime'

interface WorkspaceCrewDelegateExecutionInput {
  envelope: WorkspaceEnvelope
  sourceInstance: WorkspaceInstance
  targetInstance: WorkspaceInstance
  laneSourceSessionId: string
  workspaceRoot: Nullable<string>
  /**
   * 委托截止信号。截止到点时 runtime 会 abort 它，桥实现必须把它接到目标子 agent 的
   * 取消路径上，否则 future 虽已 timeout、子 agent 仍会泄漏到整体执行 deadline。
   */
  abortSignal: AbortSignal
}

interface WorkspaceCrewExecutionBridge {
  runDelegate: (
    input: WorkspaceCrewDelegateExecutionInput
  ) => Promise<WorkspaceEnvelopeResult>
}

export type { WorkspaceCrewDelegateExecutionInput, WorkspaceCrewExecutionBridge }
