export type AgentEngineId = 'claude-code' | 'codex'

export type AgentEngineReadinessStatus =
  | 'ready'
  | 'available'
  | 'missing'
  | 'unauthenticated'
  | 'error'

export interface AgentEngineProbeRequest {
  engineId: AgentEngineId
}

export interface AgentEngineSetupCommand {
  label: string
  command: string
}

export interface AgentEngineSetupGuidance {
  action: 'install' | 'auth'
  title: string
  description: Nullable<string>
  commands: readonly AgentEngineSetupCommand[]
  documentationUrl: Nullable<string>
  nextSteps: readonly string[]
}

export interface AgentEngineProbeReport {
  engineId: AgentEngineId
  engineName: string
  executable: string
  status: AgentEngineReadinessStatus
  ready: boolean
  versionOutput: Nullable<string>
  error: Nullable<string>
  guidance: Nullable<AgentEngineSetupGuidance>
}
