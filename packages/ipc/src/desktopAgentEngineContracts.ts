/**
 * Wire mirror of `main/agent/engines/types.ts`.
 *
 * IPC 包不能反向 import Desktop main 实现，因而这里保留传输层镜像；新增 engine id、readiness
 * 状态或 probe 字段时必须与 main 的 `EngineId` / `EngineProbeReport` 同批修改。两者不是两套
 * 业务语义：main descriptor 仍是显示名与能力事实单源，本文件只定义可序列化边界。
 */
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
