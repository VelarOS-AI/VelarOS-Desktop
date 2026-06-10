import type { SubAgentTypeId } from '../constants/typedFieldAsserts'

import type { RunProfileId } from './agent'
import type { TeamModelRouteCategory, TeamModelSelectionTrace } from './team'
import type { ToolCategoryId } from './tool'

export type SubAgentTaskMode = 'sync' | 'async'

export type SubAgentSessionStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'aborted'
  | 'wind_down'

export type SubAgentWindDownReason = 'time' | 'turn_cap' | 'user_interrupt'

export type SubAgentToolScope = 'type_default' | 'inherit' | 'custom'

export type SubAgentTaskResultStatus =
  | 'completed'
  | 'failed'
  | 'aborted'
  | 'wind_down'
  | 'running'

export interface SubAgentToolDigestEntry {
  tool: string
  outcome: 'ok' | 'error'
  hint?: LooseOptional<string>
}

export interface SubAgentTaskArtifacts {
  changed_paths?: string[]
  discovery_paths?: string[]
  verification?: {
    status: 'passed' | 'failed' | 'skipped'
    command?: LooseOptional<string>
  }
}

export interface SubAgentTaskRequest {
  agent_name?: LooseOptional<string>
  subagent_type: SubAgentTypeId
  prompt: string
  description?: LooseOptional<string>
  tool_scope?: LooseOptional<SubAgentToolScope>
  tool_categories?: LooseOptional<ToolCategoryId[]>
  thread_id?: LooseOptional<string>
  mode?: LooseOptional<SubAgentTaskMode>
  readonly?: LooseOptional<boolean>
  model?: LooseOptional<string>
  route_category?: LooseOptional<TeamModelRouteCategory>
  attachments?: LooseOptional<string[]>
  interrupt?: LooseOptional<boolean>
  run_profile?: LooseOptional<RunProfileId>
}

export interface SubAgentTaskResult {
  thread_id: string
  status: SubAgentTaskResultStatus
  summary: string
  artifacts?: LooseOptional<SubAgentTaskArtifacts>
  tool_digest?: LooseOptional<SubAgentToolDigestEntry[]>
  model_trace?: LooseOptional<TeamModelSelectionTrace>
  wind_down_reason?: LooseOptional<SubAgentWindDownReason>
  full_digest_ref?: LooseOptional<string>
}

export interface SubAgentSessionRecord {
  thread_id: string
  execution_id: string
  parent_session_id: string
  subagent_type: SubAgentTypeId
  status: SubAgentSessionStatus
  created_at: number
  updated_at: number
  request: SubAgentTaskRequest
  results: SubAgentTaskResult[]
}

export interface SubAgentWorkerOutcome {
  text: string
  result: SubAgentTaskResult
}
