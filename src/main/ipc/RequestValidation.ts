import { z } from 'zod'

import { ConfigKey } from '@velaros/core/constants/config'
import { AppError } from '@velaros/core/error'
import type { IpcRequestArgs, IpcRequestChannel } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { isHighRiskRendererIpcChannel } from './SenderSecurity'

type IpcRequestArgsSchema = z.ZodType<unknown[]>

const UnknownRecordSchema = z.record(z.string(), z.unknown())
const LooseRecordSchema = z.looseObject({})
const RequiredStringSchema = z.string().min(1)
const OptionalStringSchema = z.string().nullish()
const OptionalNumberSchema = z.number().finite().nullish()
const OptionalBooleanSchema = z.boolean().nullish()
const ConfigKeySchema = z.enum([ConfigKey.CHAT, ConfigKey.SYSTEM])

const SessionRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
})

const OptionalSessionRequestSchema = SessionRequestSchema.optional()

const EmptyArgsSchema = z.tuple([])

function single<T extends z.ZodTypeAny>(schema: T): IpcRequestArgsSchema {
  return z.tuple([schema])
}

function optionalSingle<T extends z.ZodTypeAny>(schema: T): IpcRequestArgsSchema {
  return z.union([EmptyArgsSchema, z.tuple([schema.optional()])])
}

function tuple<const Items extends readonly [z.ZodTypeAny, ...z.ZodTypeAny[]]>(
  items: Items
): IpcRequestArgsSchema {
  return z.tuple(items)
}

function withSession<Shape extends z.ZodRawShape>(
  shape: Shape
): z.ZodObject<
  Shape & {
    sessionId: typeof RequiredStringSchema
  }
> {
  return z.looseObject({
    sessionId: RequiredStringSchema,
    ...shape,
  }) as z.ZodObject<Shape & { sessionId: typeof RequiredStringSchema }>
}

const ReasonRequestSchema = withSession({
  reason: OptionalStringSchema,
})

const ChatSessionWorkspacePayloadSnapshotSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  userMessages: UnknownRecordSchema,
  assistantMessages: UnknownRecordSchema,
  toolResults: UnknownRecordSchema,
  widgetArtifacts: UnknownRecordSchema.optional(),
})

const ChatPersistSessionWorkspacePayloadsRequestSchema = z.looseObject({
  sessions: z.array(ChatSessionWorkspacePayloadSnapshotSchema),
})

const ChatSaveSessionStateRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  snapshot: LooseRecordSchema.nullish(),
})

const ChatSaveFolderRegistryRequestSchema = z.looseObject({
  snapshot: z.looseObject({
    version: z.number(),
    activeFolderId: z.string(),
    folders: z.array(LooseRecordSchema),
    updatedAt: z.number(),
  }),
})

const ChatWorkspaceCrewCancelRequestSchema = withSession({
  instanceId: RequiredStringSchema,
  reason: OptionalStringSchema,
})

const ChatWorkspaceCrewRetryRequestSchema = withSession({
  envelopeId: RequiredStringSchema,
  reason: OptionalStringSchema,
})

const ExecutionProvideInputRequestSchema = withSession({
  answer: z.string(),
})

const ExecutionProvideGuidanceRequestSchema = withSession({
  message: z.string(),
})

const ExecutionResolveConfirmationRequestSchema = withSession({
  approved: z.boolean(),
  rejectionMessage: OptionalStringSchema,
  userActionCardResults: z.array(LooseRecordSchema).nullish(),
})

const ExecutionAbortSubAgentWorkerRequestSchema = withSession({
  threadId: RequiredStringSchema,
  reason: OptionalStringSchema,
})

const ExecutionRelaySubAgentGuidanceRequestSchema = withSession({
  threadId: RequiredStringSchema,
  message: z.string(),
})

const DevWorkbenchCreateRunRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  workspaceRoot: RequiredStringSchema,
  objective: RequiredStringSchema,
})

const DevWorkbenchAbortRunRequestSchema = z.looseObject({
  runId: RequiredStringSchema,
  workspaceRoot: RequiredStringSchema,
  reason: OptionalStringSchema,
  requestedBy: OptionalStringSchema,
})

const DevWorkbenchAppendEventRequestSchema = z.looseObject({
  runId: RequiredStringSchema,
  kind: z.enum([
    'created',
    'user-command',
    'chat-dispatched',
    'trace',
    'status',
    'verification',
    'resume',
    'abort',
    'note',
    'error',
  ]),
  title: RequiredStringSchema,
  summary: OptionalStringSchema,
  payload: UnknownRecordSchema.optional(),
})

const DevWorkbenchUpdateRunRequestSchema = z.looseObject({
  runId: RequiredStringSchema,
  status: z
    .enum(['running', 'awaiting-confirmation', 'paused', 'aborted', 'completed', 'failed'])
    .optional(),
  phase: z.enum(['discover', 'plan', 'mutate', 'verify', 'repair', 'review', 'paused']).optional(),
  currentStep: z.string().optional(),
  continuationBrief: z.string().optional(),
})

const WorktreeRequestSchema = z.looseObject({
  workspaceRoot: RequiredStringSchema,
  sessionId: RequiredStringSchema,
  force: OptionalBooleanSchema,
})

const MemoryUpsertRequestSchema = z.looseObject({
  id: OptionalStringSchema,
  kind: RequiredStringSchema,
  title: RequiredStringSchema,
  summary: z.string().optional(),
  content: z.string(),
  source: z.string().optional(),
  tags: z.array(z.string()).optional(),
  metadata: UnknownRecordSchema.optional(),
})

const MemoryCreateFromChatQaRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  workspaceContextId: OptionalStringSchema,
  userMessageId: RequiredStringSchema,
  assistantMessageId: RequiredStringSchema,
  sourceMessageIds: z.array(z.string()).optional(),
  question: z.string(),
  answer: z.string(),
  targetKind: z.string().optional(),
  workspaceRoot: OptionalStringSchema,
  trigger: z.enum(['manual', 'model']).optional(),
  conversationMessageCount: z.number().optional(),
  conversationTurnCount: z.number().optional(),
  sessionLineage: LooseRecordSchema.optional(),
})

const MemoryDeleteAfterCheckpointRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  workspaceContextId: OptionalStringSchema,
  cutoffTimestamp: z.number().finite(),
})

const MemoryReindexRequestSchema = z.looseObject({}).optional()

const ScheduledTaskScheduleSchema = z.discriminatedUnion('kind', [
  z.looseObject({
    kind: z.literal('interval'),
    everyMs: z.number().positive(),
  }),
  z.looseObject({
    kind: z.literal('daily'),
    minuteOfDay: z.number().int().min(0).max(1439),
  }),
  z.looseObject({
    kind: z.literal('rrule'),
    rrule: RequiredStringSchema,
    timezone: RequiredStringSchema,
    startAt: z.number().finite(),
    endAt: OptionalNumberSchema,
    description: z.string().optional(),
  }),
])

const ScheduledTaskCreateRequestSchema = z.looseObject({
  name: RequiredStringSchema,
  prompt: z.string(),
  schedule: ScheduledTaskScheduleSchema,
  workspaceRoot: OptionalStringSchema,
  enabled: z.boolean().optional(),
})

const ScheduledTaskUpdateRequestSchema = z.looseObject({
  id: RequiredStringSchema,
  name: z.string().optional(),
  prompt: z.string().optional(),
  schedule: ScheduledTaskScheduleSchema.optional(),
  workspaceRoot: OptionalStringSchema,
  enabled: z.boolean().optional(),
})

const GenerateScheduleRuleRequestSchema = z.looseObject({
  input: RequiredStringSchema,
  timezone: z.string().optional(),
  startAt: z.number().finite().optional(),
})

const WorkbenchPathRequestSchema = z.looseObject({
  projectRoot: RequiredStringSchema,
  path: RequiredStringSchema,
})

const WorkbenchSaveFileRequestSchema = WorkbenchPathRequestSchema.extend({
  content: z.string(),
  expectedModifiedAt: OptionalNumberSchema,
  expectedSize: OptionalNumberSchema,
})

const WorkbenchCreateEntryRequestSchema = z.looseObject({
  projectRoot: RequiredStringSchema,
  parentPath: z.string().optional(),
  name: RequiredStringSchema,
  type: z.enum(['directory', 'file']),
})

const WorkbenchRenameEntryRequestSchema = WorkbenchPathRequestSchema.extend({
  newName: RequiredStringSchema,
})

const WorkbenchMoveEntryRequestSchema = WorkbenchPathRequestSchema.extend({
  parentPath: RequiredStringSchema,
  name: z.string().optional(),
})

const WorkbenchRunCommandRequestSchema = z.looseObject({
  projectRoot: RequiredStringSchema,
  command: RequiredStringSchema,
  runId: z.string().optional(),
  cwd: z.string().optional(),
  timeoutMs: z.number().positive().optional(),
  maxOutputChars: z.number().positive().optional(),
})

const WorkbenchTerminalStartRequestSchema = z.looseObject({
  projectRoot: RequiredStringSchema,
  cwd: z.string().optional(),
})

const WorkbenchTerminalInputRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  input: z.string(),
})

const WorkbenchTerminalStopRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
})

const SystemPathActionRequestSchema = withSession({
  path: RequiredStringSchema,
  editor: z.string().optional(),
})

const SystemFileChangeRequestSchema = withSession({
  changeId: RequiredStringSchema,
  path: z.string().optional(),
})

const SystemCaptureWorkspaceCheckpointRequestSchema = withSession({
  checkpointId: RequiredStringSchema,
  label: z.string().optional(),
  rootPath: OptionalStringSchema,
})

const SystemRestoreWorkspaceCheckpointRequestSchema = withSession({
  snapshot: LooseRecordSchema,
})

const SystemDeleteWorkspaceCheckpointRequestSchema = withSession({
  checkpointId: RequiredStringSchema,
  snapshot: LooseRecordSchema,
})

const SystemToolInstallRequestSchema = z.looseObject({
  suggestionId: RequiredStringSchema,
})

const SystemWorkspaceRootMutationRequestSchema = withSession({
  path: RequiredStringSchema,
  scope: z.literal('project').optional(),
  activate: z.boolean().optional(),
})

const SystemWorkspaceGitCommitRequestSchema = withSession({
  locale: z.string().optional(),
  message: z.string().optional(),
  paths: z.array(z.string()).optional(),
}).optional()

const SystemWorkspaceGitFileActionRequestSchema = withSession({
  action: z.enum(['discard', 'stage', 'unstage']),
  path: RequiredStringSchema,
})

const SystemWorkspaceGitSwitchBranchRequestSchema = withSession({
  branch: RequiredStringSchema,
  create: z.boolean().optional(),
  locale: z.string().optional(),
})

const SystemWorkspaceGitCreateBranchRequestSchema = withSession({
  branch: RequiredStringSchema,
})

const SystemWorkspaceGitInitializeRepositoryRequestSchema = withSession({})

const SystemWorkspaceGitActionRequestSchema = withSession({
  action: z.enum(['update', 'upload']),
  githubToken: z.string().optional(),
  privateKeyPath: z.string().optional(),
  sshKeyPath: z.string().optional(),
})

const SystemBackgroundTaskTerminateRequestSchema = withSession({
  taskId: RequiredStringSchema,
  sessionId: z.string().optional(),
  force: z.boolean().optional(),
})

const SystemSessionBackgroundTasksTerminateRequestSchema = SessionRequestSchema.optional()

const SystemLocalAttachmentFileWriteRequestSchema = withSession({
  path: RequiredStringSchema,
  content: z.string(),
  expectedSize: OptionalNumberSchema,
  expectedLastModified: OptionalNumberSchema,
})

const SystemRelaunchAppRequestSchema = z
  .looseObject({
    reason: OptionalStringSchema,
  })
  .optional()

const IpcRequestArgSchemas = {
  [IpcChannel.Chat_PersistSessionWorkspacePayloads]: single(
    ChatPersistSessionWorkspacePayloadsRequestSchema
  ),
  [IpcChannel.Chat_PersistSessionWorkspacePayloadsSync]: single(
    ChatPersistSessionWorkspacePayloadsRequestSchema
  ),
  [IpcChannel.Chat_CancelWorkspaceCrewInstance]: single(ChatWorkspaceCrewCancelRequestSchema),
  [IpcChannel.Chat_ClearWorkspaceCrewSession]: single(ReasonRequestSchema),
  [IpcChannel.Chat_ReconcileWorkspaceCrewSession]: single(ReasonRequestSchema),
  [IpcChannel.Chat_RetryWorkspaceCrewEnvelope]: single(ChatWorkspaceCrewRetryRequestSchema),
  [IpcChannel.Chat_SaveSessionState]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_SaveSessionStateSync]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistry]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistrySync]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Config_Set]: tuple([ConfigKeySchema, LooseRecordSchema]),
  [IpcChannel.DevWorkbench_AbortRun]: single(DevWorkbenchAbortRunRequestSchema),
  [IpcChannel.DevWorkbench_AppendEvent]: single(DevWorkbenchAppendEventRequestSchema),
  [IpcChannel.DevWorkbench_CreateRun]: single(DevWorkbenchCreateRunRequestSchema),
  [IpcChannel.DevWorkbench_InitSessionBranch]: single(WorktreeRequestSchema),
  [IpcChannel.DevWorkbench_UpdateRun]: single(DevWorkbenchUpdateRunRequestSchema),
  [IpcChannel.Execution_AbortSubAgentWorker]: single(ExecutionAbortSubAgentWorkerRequestSchema),
  [IpcChannel.Execution_ProvideGuidance]: single(ExecutionProvideGuidanceRequestSchema),
  [IpcChannel.Execution_ProvideInput]: single(ExecutionProvideInputRequestSchema),
  [IpcChannel.Execution_RelaySubAgentGuidance]: single(ExecutionRelaySubAgentGuidanceRequestSchema),
  [IpcChannel.Execution_ResolveConfirmation]: single(ExecutionResolveConfirmationRequestSchema),
  [IpcChannel.Memory_ApproveCandidate]: single(RequiredStringSchema),
  [IpcChannel.Memory_CreateFromChatQa]: single(MemoryCreateFromChatQaRequestSchema),
  [IpcChannel.Memory_CreateFromChatQaBackground]: single(MemoryCreateFromChatQaRequestSchema),
  [IpcChannel.Memory_Delete]: single(RequiredStringSchema),
  [IpcChannel.Memory_DeleteAfterCheckpoint]: single(MemoryDeleteAfterCheckpointRequestSchema),
  [IpcChannel.Memory_Optimize]: EmptyArgsSchema,
  [IpcChannel.Memory_Reindex]: optionalSingle(MemoryReindexRequestSchema),
  [IpcChannel.Memory_SetArchived]: tuple([RequiredStringSchema, z.boolean()]),
  [IpcChannel.Memory_Upsert]: single(MemoryUpsertRequestSchema),
  [IpcChannel.Scheduler_CreateTask]: single(ScheduledTaskCreateRequestSchema),
  [IpcChannel.Scheduler_DeleteTask]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_GenerateRule]: single(GenerateScheduleRuleRequestSchema),
  [IpcChannel.Scheduler_RunNow]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_UpdateTask]: single(ScheduledTaskUpdateRequestSchema),
  [IpcChannel.System_AddWorkspaceRoot]: single(SystemWorkspaceRootMutationRequestSchema),
  [IpcChannel.System_CaptureWorkspaceCheckpoint]: single(
    SystemCaptureWorkspaceCheckpointRequestSchema
  ),
  [IpcChannel.System_CommitWorkspaceGitChanges]: optionalSingle(
    SystemWorkspaceGitCommitRequestSchema
  ),
  [IpcChannel.System_CreateWorkspaceGitBranch]: single(SystemWorkspaceGitCreateBranchRequestSchema),
  [IpcChannel.System_DeleteSession]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.System_DeleteWorkspaceCheckpoint]: single(
    SystemDeleteWorkspaceCheckpointRequestSchema
  ),
  [IpcChannel.System_DeleteWorktree]: single(WorktreeRequestSchema),
  [IpcChannel.System_InstallTool]: single(SystemToolInstallRequestSchema),
  [IpcChannel.System_OpenMicrophoneSettings]: EmptyArgsSchema,
  [IpcChannel.System_OpenPath]: single(SystemPathActionRequestSchema),
  [IpcChannel.System_PerformWorkspaceGitAction]: single(SystemWorkspaceGitActionRequestSchema),
  [IpcChannel.System_PerformWorkspaceGitFileAction]: single(
    SystemWorkspaceGitFileActionRequestSchema
  ),
  [IpcChannel.System_InitializeWorkspaceGitRepository]: single(
    SystemWorkspaceGitInitializeRepositoryRequestSchema
  ),
  [IpcChannel.System_RefreshShellEnvironment]: EmptyArgsSchema,
  [IpcChannel.System_RelaunchApp]: optionalSingle(SystemRelaunchAppRequestSchema),
  [IpcChannel.System_RemoveWorkspaceRoot]: single(SystemWorkspaceRootMutationRequestSchema),
  [IpcChannel.System_RescanProjectDiscovery]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.System_RestoreFileChange]: single(SystemFileChangeRequestSchema),
  [IpcChannel.System_RestoreWorkspaceCheckpoint]: single(
    SystemRestoreWorkspaceCheckpointRequestSchema
  ),
  [IpcChannel.System_RevealPath]: single(SystemPathActionRequestSchema),
  [IpcChannel.System_RollbackFileChange]: single(SystemFileChangeRequestSchema),
  [IpcChannel.System_SetActiveWorkspaceRoot]: single(SystemWorkspaceRootMutationRequestSchema),
  [IpcChannel.System_SetSystemWorkspaceActive]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.System_SwitchWorkspaceGitBranch]: single(SystemWorkspaceGitSwitchBranchRequestSchema),
  [IpcChannel.System_TerminateBackgroundTask]: single(SystemBackgroundTaskTerminateRequestSchema),
  [IpcChannel.System_TerminateSessionBackgroundTasks]: optionalSingle(
    SystemSessionBackgroundTasksTerminateRequestSchema
  ),
  [IpcChannel.System_WriteLocalAttachmentFile]: single(SystemLocalAttachmentFileWriteRequestSchema),
  [IpcChannel.Workbench_CreateEntry]: single(WorkbenchCreateEntryRequestSchema),
  [IpcChannel.Workbench_DeleteEntry]: single(WorkbenchPathRequestSchema),
  [IpcChannel.Workbench_MoveEntry]: single(WorkbenchMoveEntryRequestSchema),
  [IpcChannel.Workbench_RenameEntry]: single(WorkbenchRenameEntryRequestSchema),
  [IpcChannel.Workbench_RunCommand]: single(WorkbenchRunCommandRequestSchema),
  [IpcChannel.Workbench_SaveFile]: single(WorkbenchSaveFileRequestSchema),
  [IpcChannel.Workbench_SaveFileSync]: single(WorkbenchSaveFileRequestSchema),
  [IpcChannel.Workbench_StartTerminalSession]: single(WorkbenchTerminalStartRequestSchema),
  [IpcChannel.Workbench_StopTerminalSession]: single(WorkbenchTerminalStopRequestSchema),
  [IpcChannel.Workbench_WriteTerminalInput]: single(WorkbenchTerminalInputRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>

const IpcRequestArgSchemaRegistry = IpcRequestArgSchemas as Partial<
  Record<IpcRequestChannel, IpcRequestArgsSchema>
>

function formatValidationIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'unknown schema error'
  const path = issue.path.isEmpty ? '<args>' : issue.path.join('.')
  return `${path}: ${issue.message}`
}

export function validateIpcRequestArgs<C extends IpcRequestChannel>(
  channel: C,
  args: IpcRequestArgs<C>
): IpcRequestArgs<C> {
  const schema = IpcRequestArgSchemaRegistry[channel]
  if (!schema) {
    if (isHighRiskRendererIpcChannel(channel)) {
      throw new AppError(
        'VALIDATION',
        'Missing IPC request schema for high-risk channel',
        undefined,
        { channel }
      )
    }
    return args
  }

  const result = schema.safeParse(args)
  if (!result.success) {
    throw new AppError('VALIDATION', 'Invalid IPC request payload', undefined, {
      channel,
      issue: formatValidationIssue(result.error),
    })
  }

  return result.data as IpcRequestArgs<C>
}

export function hasIpcRequestSchema(channel: IpcRequestChannel): boolean {
  return Boolean(IpcRequestArgSchemaRegistry[channel])
}
