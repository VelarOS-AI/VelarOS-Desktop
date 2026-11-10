/** Desktop 长期团队、任务事实与规范工作会话的产品合同。 */
import type { DesktopCapabilityScope } from './desktopCapabilityContracts'

export interface WorkbenchBinding {
  space: DesktopCapabilityScope
  workspaceRoot: Nullable<string>
  browserSiteUrl: Nullable<string>
}

interface TeamMember {
  personId: string
  responsibility: string
}

export interface TeamSessionDescriptor {
  id: string
  teamId: string
  personId: string
  taskId: Nullable<string>
  purpose: 'leader' | 'task'
  binding: WorkbenchBinding
  createdAt: number
}

/** 引用只定位材料，不授予读取文件或访问网址的权限。 */
type TeamArtifactReference =
  { kind: 'file'; label: string; path: string } | { kind: 'url'; label: string; url: string }

interface TeamTaskResult {
  inputMessageId: string
  summary: string
  artifacts: TeamArtifactReference[]
  personId: string
  submittedAt: number
}

export interface TeamDispatchOutcome {
  status: 'completed' | 'failed' | 'cancelled' | 'waiting' | 'interrupted'
  reason: Nullable<string>
}

/** 只保存已发生的投递与收场回执，实时执行状态仍由 Runtime 提供。 */
interface TeamTaskDispatch {
  inputMessageId: string
  sessionId: string
  createdAt: number
  settled: Nullable<TeamDispatchOutcome & { settledAt: number }>
}

export interface TeamTask {
  id: string
  title: string
  description: string
  acceptanceCriteria: string
  assigneePersonId: Nullable<string>
  dependsOnTaskIds: string[]
  inputRefs: TeamArtifactReference[]
  phase: 'open' | 'review' | 'accepted' | 'cancelled'
  dispatches: TeamTaskDispatch[]
  result: Nullable<TeamTaskResult>
  review: Nullable<{ decision: 'accept' | 'revise'; reason: string; reviewedAt: number }>
  createdAt: number
  updatedAt: number
}

export interface Team {
  id: string
  name: string
  rules: string
  binding: WorkbenchBinding
  leaderPersonId: string
  leaderSessionId: string
  members: TeamMember[]
  tasks: TeamTask[]
  sessions: TeamSessionDescriptor[]
  archivedAt: Nullable<number>
  revision: number
  createdAt: number
  updatedAt: number
}

export interface TeamCatalog {
  teams: Team[]
}

export interface TeamRequest {
  teamId: string
}

export interface TeamMutationRequest extends TeamRequest {
  expectedRevision: number
}

export interface TeamCreateRequest {
  expectedRevision: 0
  name: string
  leaderPersonId: string
  binding: WorkbenchBinding
}

export interface TeamRulesUpdateRequest extends TeamMutationRequest {
  rules: string
}

export interface TeamArchiveRequest extends TeamMutationRequest {
  archived: boolean
}

export interface TeamMemberAddRequest extends TeamMutationRequest {
  personId: string
  responsibility: string
}

export interface TeamMemberRemoveRequest extends TeamMutationRequest {
  personId: string
}

export interface TeamTaskCreateRequest extends TeamMutationRequest {
  title: string
  description: string
  acceptanceCriteria: string
  assigneePersonId: Nullable<string>
  dependsOnTaskIds: string[]
  inputRefs: TeamArtifactReference[]
}

export interface TeamTaskAssignRequest extends TeamMutationRequest {
  taskId: string
  personId: string
}

export interface TeamTaskDispatchRequest extends TeamMutationRequest {
  taskId: string
}

export interface TeamTaskResultRequest extends TeamMutationRequest {
  taskId: string
  inputMessageId: string
  summary: string
  artifacts: TeamArtifactReference[]
}

export interface TeamTaskReviewRequest extends TeamMutationRequest {
  taskId: string
  decision: 'accept' | 'revise'
  reason: string
}

export interface TeamTaskCancelRequest extends TeamMutationRequest {
  taskId: string
}

export interface TeamDispatchReceipt {
  team: Team
  session: TeamSessionDescriptor
  inputMessageId: string
}
