import { z } from 'zod'

import { ConfigKey } from '@velaros/core/constants/config'
import {
  ReasoningLevelValues,
  WorkspaceSpaceKindValues,
} from '@velaros/core/constants/typedFieldAsserts'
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
const ConfigKeySchema = z.enum([ConfigKey.CHAT, ConfigKey.SYSTEM])
const ScheduledTaskSpaceSchema = z.enum(WorkspaceSpaceKindValues)
const ReasoningLevelSchema = z.enum(ReasoningLevelValues)
const PromptFeaturesSchema = z.array(RequiredStringSchema).optional()
const ExternalAgentWorkspaceBindingSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  workspaceSpace: z.enum(WorkspaceSpaceKindValues),
  workspaceRoot: z.string().max(4_096).nullish(),
  browserSiteUrl: z.string().max(4_096).nullish(),
})
const RealtimeAudioProviderConfigSchema = z.looseObject({
  baseURL: z.string().max(2_048),
  model: z.string().max(300),
  voice: z.string().max(300),
  reasoningEffort: z.enum(['low', 'medium', 'high']),
})

const RealtimeAudioConfigSchema = z.looseObject({
  enabled: z.boolean(),
  provider: z.enum(['velar', 'openai', 'google']),
  providers: z.looseObject({
    openai: RealtimeAudioProviderConfigSchema,
    google: RealtimeAudioProviderConfigSchema,
  }),
})

const RealtimeAudioSettingsUpdateRequestSchema = z.looseObject({
  config: RealtimeAudioConfigSchema,
  apiKey: z.string().max(2_048).optional(),
  apiKeyProvider: z.enum(['openai', 'google']).optional(),
  clearApiKey: z.boolean().optional(),
})

const RealtimeAudioClientSecretRequestSchema = z.looseObject({
  safetyIdentifier: z.string().max(512).optional(),
})

const RealtimeAudioWebRtcCallRequestSchema = z.looseObject({
  sdp: z.string().min(1).max(128_000),
  safetyIdentifier: z.string().max(512).optional(),
})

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

const ChatGenerateSuggestionsRequestSchema = withSession({
  phase: z.enum(['new-session', 'next-turn']),
  locale: z.enum(['zh-CN', 'en-US']),
  space: z.enum(WorkspaceSpaceKindValues).optional(),
  workspaceRoot: z.string().max(4_096).optional(),
  browserSiteUrl: z.string().max(4_096).optional(),
  workspaceHint: z.string().max(4_096).optional(),
  transcript: z.string().max(60_000).optional(),
  provider: z.string().max(120).optional(),
  model: z.string().max(300).optional(),
  thinkingDepth: ReasoningLevelSchema.optional(),
})

const ChatWorkspaceCrewCancelRequestSchema = withSession({
  instanceId: RequiredStringSchema,
  reason: OptionalStringSchema,
})

const ChatWorkspaceCrewBrowserPreviewRequestSchema = withSession({
  instanceId: RequiredStringSchema,
  maxWidth: z.number().int().min(240).max(1_280).optional(),
  quality: z.number().int().min(35).max(90).optional(),
})

const ChatWorkspaceCrewRetryRequestSchema = withSession({
  envelopeId: RequiredStringSchema,
  reason: OptionalStringSchema,
})

const ExecutionProvideInputRequestSchema = withSession({
  answer: z.string(),
})

const ExecutionProvideGuidanceRequestSchema = withSession({
  message: LooseRecordSchema,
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

const ChatUpdateGoalLifecycleRequestSchema = withSession({
  action: z.enum(['resume', 'pause', 'block', 'complete', 'cancel', 'remove']),
})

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
  space: ScheduledTaskSpaceSchema.optional(),
  workspaceRoot: OptionalStringSchema,
  browserUrl: RequiredStringSchema.nullish(),
  provider: RequiredStringSchema.nullish(),
  model: RequiredStringSchema.nullish(),
  reasoningLevel: ReasoningLevelSchema.nullish(),
  promptFeatures: PromptFeaturesSchema,
  goalMode: z.boolean().optional(),
  enabled: z.boolean().optional(),
})

const ScheduledTaskUpdateRequestSchema = z.looseObject({
  id: RequiredStringSchema,
  name: z.string().optional(),
  prompt: z.string().optional(),
  schedule: ScheduledTaskScheduleSchema.optional(),
  space: ScheduledTaskSpaceSchema.optional(),
  workspaceRoot: OptionalStringSchema,
  browserUrl: RequiredStringSchema.nullish(),
  provider: RequiredStringSchema.nullish(),
  model: RequiredStringSchema.nullish(),
  reasoningLevel: ReasoningLevelSchema.nullish(),
  promptFeatures: PromptFeaturesSchema,
  goalMode: z.boolean().optional(),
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

const WorkbenchEditorCommandResultSchema = z.looseObject({
  commandId: RequiredStringSchema,
  success: z.boolean(),
  message: z.string(),
  data: UnknownRecordSchema.optional(),
})

const WorkbenchRestoreDeletedEntryRequestSchema = z.looseObject({
  projectRoot: RequiredStringSchema,
  restoreId: RequiredStringSchema,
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
  signal: z.enum(['SIGINT', 'SIGTERM']).optional(),
  skipForceKill: z.boolean().optional(),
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
  startPoint: z.string().optional(),
  locale: z.string().optional(),
})

const SystemWorkspaceGitCreateBranchRequestSchema = withSession({
  branch: RequiredStringSchema,
})

const SystemWorkspaceGitInitializeRepositoryRequestSchema = withSession({})

const SystemWorkspaceGitActionRequestSchema = withSession({
  action: z.enum(['fetch', 'update', 'upload']),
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

const SystemLocalSpeechTranscriptionRequestSchema = z.looseObject({
  audioBase64: z
    .string()
    .min(60)
    .max(8 * 1024 * 1024),
  locale: z.string().trim().min(2).max(32),
})

const CloudAccountSignInRequestSchema = z.looseObject({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(1_024),
})

const CloudAccountGoogleSignInRequestSchema = z.looseObject({})

const CloudAccountRedeemRequestSchema = z.looseObject({
  code: z.string().trim().min(6).max(64),
})

const CloudFeedbackSubmissionSchema = z.looseObject({
  message: z.string().trim().min(1).max(10_000),
  appVersion: z.string().max(100).optional(),
  platform: z.string().max(200).optional(),
  images: z
    .array(
      z.looseObject({
        name: z.string().min(1).max(255),
        mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
        bytes: z.instanceof(Uint8Array),
      })
    )
    .max(4),
})

const CloudSupportChatRequestSchema = z.looseObject({
  message: z.string().trim().min(1).max(2_000),
  history: z
    .array(
      z.looseObject({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(4_000),
      })
    )
    .max(12)
    .optional(),
  locale: z.string().trim().min(2).max(32).optional(),
  appVersion: z.string().max(100).optional(),
  platform: z.string().max(200).optional(),
})

const IpcRequestArgSchemas = {
  [IpcChannel.App_CheckForUpdates]: EmptyArgsSchema,
  [IpcChannel.App_DownloadUpdate]: EmptyArgsSchema,
  [IpcChannel.App_RestartToUpdate]: EmptyArgsSchema,
  [IpcChannel.Account_SignIn]: single(CloudAccountSignInRequestSchema),
  [IpcChannel.Account_SignInGoogle]: single(CloudAccountGoogleSignInRequestSchema),
  [IpcChannel.Account_SignOut]: EmptyArgsSchema,
  [IpcChannel.Account_GetSnapshot]: EmptyArgsSchema,
  [IpcChannel.Account_GetBenefits]: EmptyArgsSchema,
  [IpcChannel.Account_GetModelBilling]: single(
    z.looseObject({
      provider: z.string().trim().min(1).max(80).optional(),
      cursor: z.string().datetime().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
  ),
  [IpcChannel.Account_UpdateManagedModelTier]: single(
    z.enum(['free', 'lite', 'balance', 'pro', 'extra'])
  ),
  [IpcChannel.Account_RedeemCode]: single(CloudAccountRedeemRequestSchema),
  [IpcChannel.Account_SubmitFeedback]: single(CloudFeedbackSubmissionSchema),
  [IpcChannel.Account_AskSupport]: single(CloudSupportChatRequestSchema),
  [IpcChannel.Account_OpenWebsitePage]: single(z.enum(['register', 'pricing'])),
  [IpcChannel.Account_OpenAccountPage]: single(z.enum(['manageSubscription', 'topUpApiBalance'])),
  [IpcChannel.Chat_PersistSessionWorkspacePayloads]: single(
    ChatPersistSessionWorkspacePayloadsRequestSchema
  ),
  [IpcChannel.Chat_PersistSessionWorkspacePayloadsSync]: single(
    ChatPersistSessionWorkspacePayloadsRequestSchema
  ),
  [IpcChannel.Chat_CaptureWorkspaceCrewBrowserPreview]: single(
    ChatWorkspaceCrewBrowserPreviewRequestSchema
  ),
  [IpcChannel.Chat_StartWorkspaceCrewBrowserPreviewStream]: single(
    ChatWorkspaceCrewBrowserPreviewRequestSchema
  ),
  [IpcChannel.Chat_StopWorkspaceCrewBrowserPreviewStream]: EmptyArgsSchema,
  [IpcChannel.Chat_CancelWorkspaceCrewInstance]: single(ChatWorkspaceCrewCancelRequestSchema),
  [IpcChannel.Chat_ClearWorkspaceCrewSession]: single(ReasonRequestSchema),
  [IpcChannel.Chat_ReconcileWorkspaceCrewSession]: single(ReasonRequestSchema),
  [IpcChannel.Chat_RetryWorkspaceCrewEnvelope]: single(ChatWorkspaceCrewRetryRequestSchema),
  [IpcChannel.Chat_UpdateGoalLifecycle]: single(ChatUpdateGoalLifecycleRequestSchema),
  [IpcChannel.Chat_GetGoalLifecycle]: single(SessionRequestSchema),
  [IpcChannel.ExternalAgent_GetStatus]: single(SessionRequestSchema),
  [IpcChannel.ExternalAgent_StartPairing]: single(ExternalAgentWorkspaceBindingSchema),
  [IpcChannel.ExternalAgent_Disconnect]: single(SessionRequestSchema),
  [IpcChannel.Chat_FlaggedTaskList]: single(SessionRequestSchema),
  [IpcChannel.Chat_FlaggedTaskListByRoot]: single(
    z.looseObject({ workspaceRoot: OptionalStringSchema })
  ),
  [IpcChannel.Chat_FlaggedTaskDetail]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskAccept]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskAcceptMany]: single(
    z.looseObject({ taskIds: z.array(RequiredStringSchema).max(200) })
  ),
  [IpcChannel.Chat_FlaggedTaskDismiss]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_GenerateSuggestions]: single(ChatGenerateSuggestionsRequestSchema),
  [IpcChannel.Chat_SaveSessionState]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_DeleteSessionState]: single(SessionRequestSchema),
  [IpcChannel.Chat_SaveSessionStateSync]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistry]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistrySync]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Config_Set]: tuple([ConfigKeySchema, LooseRecordSchema]),
  [IpcChannel.RealtimeAudio_GetSettings]: EmptyArgsSchema,
  [IpcChannel.RealtimeAudio_UpdateSettings]: single(RealtimeAudioSettingsUpdateRequestSchema),
  [IpcChannel.RealtimeAudio_CreateClientSecret]: optionalSingle(
    RealtimeAudioClientSecretRequestSchema
  ),
  [IpcChannel.RealtimeAudio_CreateWebRtcCall]: single(RealtimeAudioWebRtcCallRequestSchema),
  [IpcChannel.Execution_AbortSubAgentWorker]: single(ExecutionAbortSubAgentWorkerRequestSchema),
  [IpcChannel.Execution_ProvideGuidance]: single(ExecutionProvideGuidanceRequestSchema),
  [IpcChannel.Execution_ProvideInput]: single(ExecutionProvideInputRequestSchema),
  [IpcChannel.Execution_RelaySubAgentGuidance]: single(ExecutionRelaySubAgentGuidanceRequestSchema),
  [IpcChannel.Execution_ResolveConfirmation]: single(ExecutionResolveConfirmationRequestSchema),
  [IpcChannel.Scheduler_CreateTask]: single(ScheduledTaskCreateRequestSchema),
  [IpcChannel.Scheduler_DeleteTask]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_GenerateRule]: single(GenerateScheduleRuleRequestSchema),
  [IpcChannel.Scheduler_RunNow]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_TerminateRun]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_UpdateTask]: single(ScheduledTaskUpdateRequestSchema),
  [IpcChannel.MemoryTree_RunDreamNow]: EmptyArgsSchema,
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
  [IpcChannel.System_InstallTool]: single(SystemToolInstallRequestSchema),
  [IpcChannel.System_OpenMicrophoneSettings]: EmptyArgsSchema,
  [IpcChannel.System_GetMicrophonePermissionStatus]: EmptyArgsSchema,
  [IpcChannel.System_RequestMicrophonePermission]: EmptyArgsSchema,
  [IpcChannel.System_TranscribeLocalSpeech]: single(SystemLocalSpeechTranscriptionRequestSchema),
  [IpcChannel.System_GetScreenRecordingPermissionStatus]: EmptyArgsSchema,
  [IpcChannel.System_RequestScreenRecordingPermission]: EmptyArgsSchema,
  [IpcChannel.System_GetAccessibilityPermissionStatus]: EmptyArgsSchema,
  [IpcChannel.System_RequestAccessibilityPermission]: EmptyArgsSchema,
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
  [IpcChannel.Workbench_AcknowledgeEditorCommand]: single(WorkbenchEditorCommandResultSchema),
  [IpcChannel.Workbench_DeleteEntry]: single(WorkbenchPathRequestSchema),
  [IpcChannel.Workbench_MoveEntry]: single(WorkbenchMoveEntryRequestSchema),
  [IpcChannel.Workbench_RenameEntry]: single(WorkbenchRenameEntryRequestSchema),
  [IpcChannel.Workbench_RestoreDeletedEntry]: single(WorkbenchRestoreDeletedEntryRequestSchema),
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
