// 团队读取和变更均通过可信来源与领域参数边界。
import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

import {
  TeamArchiveRequestSchema,
  TeamCreateRequestSchema,
  TeamMemberAddRequestSchema,
  TeamMemberRemoveRequestSchema,
  TeamRulesUpdateRequestSchema,
  TeamTaskAssignRequestSchema,
  TeamTaskCancelRequestSchema,
  TeamTaskCreateRequestSchema,
  TeamTaskDispatchRequestSchema,
  TeamTaskReviewRequestSchema,
} from '../../domain/rules/TeamRules'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

export const TeamIpcRequestArgSchemas = {
  [IpcChannel.Team_GetCatalog]: EmptyArgsSchema,
  [IpcChannel.Team_Create]: single(TeamCreateRequestSchema),
  [IpcChannel.Team_UpdateRules]: single(TeamRulesUpdateRequestSchema),
  [IpcChannel.Team_Archive]: single(TeamArchiveRequestSchema),
  [IpcChannel.Team_AddMember]: single(TeamMemberAddRequestSchema),
  [IpcChannel.Team_RemoveMember]: single(TeamMemberRemoveRequestSchema),
  [IpcChannel.Team_CreateTask]: single(TeamTaskCreateRequestSchema),
  [IpcChannel.Team_AssignTask]: single(TeamTaskAssignRequestSchema),
  [IpcChannel.Team_DispatchTask]: single(TeamTaskDispatchRequestSchema),
  [IpcChannel.Team_ReviewTask]: single(TeamTaskReviewRequestSchema),
  [IpcChannel.Team_CancelTask]: single(TeamTaskCancelRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
