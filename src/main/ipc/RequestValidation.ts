import { ReasoningLevelValues } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { z } from 'zod'

import type { IpcRequestArgs, IpcRequestChannel } from '@velaros/ipc'
import {
  ConfigKey,
  ImageGenerationProviderIds,
  MediaGenerationKinds,
  VideoGenerationProviderIds,
  WebSearchProviderIds,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { WorkspaceSpaceKindValues } from '@shared/capabilities/DesktopCapabilityScopes'

import { isHighRiskRendererIpcChannel } from './SenderSecurity'

type IpcRequestArgsSchema = z.ZodType<unknown[]>

const UnknownRecordSchema = z.record(z.string(), z.unknown())
const LooseRecordSchema = z.looseObject({})

/**
 * mod 设置分片写入：值只认三种原语（对象/数组没有对应的声明式控件，进来即拒）。
 *
 * 这是「形态宽容 / 语义零宽容」的写入侧：读取路径对磁盘上的陈旧值极度宽容（原样保真），
 * 但**新写入的值必须合法**——否则宽容读会把非法值一路带回磁盘，孤儿保全就变成垃圾沉淀。
 */
const ModSettingValueSchema = z.union([z.boolean(), z.string(), z.number().finite()])
const ModSettingsPatchRequestSchema = z.object({
  modId: z.string().trim().min(1),
  values: z.record(z.string().min(1), ModSettingValueSchema),
})
const WebSearchSetApiKeyRequestSchema = z.object({
  provider: z.enum(WebSearchProviderIds),
  apiKey: z.string().max(8_192),
})
const MediaGenerationCredentialStatusRequestSchema = z.object({
  kind: z.enum(MediaGenerationKinds),
})
const MediaGenerationSetApiKeyRequestSchema = z
  .object({
    kind: z.enum(MediaGenerationKinds),
    provider: z.union([z.enum(ImageGenerationProviderIds), z.enum(VideoGenerationProviderIds)]),
    apiKey: z.string().max(8_192),
  })
  .superRefine((value, context) => {
    const allowed =
      value.kind === 'image'
        ? (ImageGenerationProviderIds as readonly string[])
        : (VideoGenerationProviderIds as readonly string[])
    if (!allowed.includes(value.provider))
      context.addIssue({
        code: 'custom',
        path: ['provider'],
        message: `Provider ${value.provider} does not support ${value.kind} generation.`,
      })
  })
const RequiredStringSchema = z.string().min(1)
const OptionalStringSchema = z.string().nullish()
const OptionalNumberSchema = z.number().finite().nullish()
const ConfigKeySchema = z.enum([
  ConfigKey.CHAT,
  ConfigKey.SYSTEM,
  ConfigKey.PROJECT,
  ConfigKey.BROWSER,
])
const ScheduledTaskSpaceSchema = z.enum(WorkspaceSpaceKindValues)
const ReasoningLevelSchema = z.enum(ReasoningLevelValues)
const PromptFeaturesSchema = z.array(RequiredStringSchema).optional()
const ExecutionModesSchema = z.array(z.enum(['goal', 'plan'])).optional()
const ExternalAgentDeviceRequestSchema = z.looseObject({ scope: z.literal('device') })
const AgentEngineProbeRequestSchema = z.looseObject({
  engineId: z.enum(['claude-code', 'codex']),
})
const SessionRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
})

const HookTaskSubmissionSchema = z.object({
  commandId: RequiredStringSchema,
  deliveryId: RequiredStringSchema,
})
const ChatSendRequestSchema = z
  .looseObject({
    sessionId: RequiredStringSchema,
    hookSubmission: HookTaskSubmissionSchema.optional(),
    messages: z.array(
      z.looseObject({
        messageId: z.string().optional(),
        role: z.enum(['user', 'assistant']),
        textBlocks: z.array(z.string()),
        toolCalls: z.array(LooseRecordSchema),
      })
    ),
  })
  .superRefine((request, context) => {
    if (!request.hookSubmission) return
    const latestUser = [...request.messages].reverse().find((message) => message.role === 'user')
    if (
      latestUser?.messageId !== request.hookSubmission.commandId ||
      !latestUser.textBlocks.some((text) => !isBlank(text))
    )
      context.addIssue({
        code: 'custom',
        message: 'Hook submission must include its command input.',
      })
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

const ChatSessionPayloadSnapshotSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  userMessages: UnknownRecordSchema,
  assistantMessages: UnknownRecordSchema,
  toolResults: UnknownRecordSchema,
  widgetArtifacts: UnknownRecordSchema.optional(),
})

const ChatPersistSessionPayloadsRequestSchema = z.looseObject({
  sessions: z.array(ChatSessionPayloadSnapshotSchema),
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

const ChatBrowserPreviewStreamRequestSchema = withSession({
  browserScopeId: OptionalStringSchema,
  maxWidth: z.number().int().min(240).max(1_280).optional(),
  quality: z.number().int().min(35).max(90).optional(),
})

const ExecutionProvideInputRequestSchema = withSession({
  answer: z.string(),
})

const ExecutionProvideGuidanceRequestSchema = withSession({
  message: LooseRecordSchema,
})

const ExecutionResolveConfirmationRequestSchema = withSession({
  confirmationId: z.string().min(1).optional(),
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
  idempotencyKey: RequiredStringSchema.nullish(),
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
  executionModes: ExecutionModesSchema,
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
  executionModes: ExecutionModesSchema,
  enabled: z.boolean().optional(),
})

const GenerateScheduleRuleRequestSchema = z.looseObject({
  input: RequiredStringSchema,
  timezone: z.string().optional(),
  startAt: z.number().finite().optional(),
})

const WorkspaceProjectListDirectoryRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  path: z.string().optional(),
  includeHidden: z.boolean().optional(),
  limit: z.number().positive().optional(),
})

const WorkspaceProjectReadFileRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  path: RequiredStringSchema,
  maxChars: z.number().positive().optional(),
})

const WorkspaceProjectSearchEntriesRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  query: z.string(),
  path: z.string().optional(),
  includeHidden: z.boolean().optional(),
  limit: z.number().positive().optional(),
  maxDepth: z.number().nonnegative().optional(),
})

const WorkspaceProjectSearchContentRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  query: z.string(),
  path: z.string().optional(),
  includeHidden: z.boolean().optional(),
  limit: z.number().positive().optional(),
  maxDepth: z.number().nonnegative().optional(),
  maxResultsPerFile: z.number().positive().optional(),
})

const WorkspaceProjectRunCommandRequestSchema = withSession({
  projectRoot: RequiredStringSchema.optional(),
  command: RequiredStringSchema,
  runId: RequiredStringSchema.max(256).optional(),
  cwd: z.string().optional(),
  timeoutMs: z.number().positive().optional(),
  maxOutputChars: z.number().positive().optional(),
})

const SystemPathActionRequestSchema = withSession({
  path: RequiredStringSchema,
})

const DesktopProjectFileChangeRequestSchema = withSession({
  changeId: RequiredStringSchema,
  path: z.string().optional(),
})

const DesktopProjectCheckpointCaptureRequestSchema = withSession({
  checkpointId: RequiredStringSchema,
  label: z.string().optional(),
  rootPath: OptionalStringSchema,
  openRun: z.boolean().optional(),
})

const DesktopProjectCheckpointRestoreRequestSchema = withSession({
  snapshot: LooseRecordSchema,
})

const DesktopProjectCheckpointDeleteRequestSchema = withSession({
  checkpointId: RequiredStringSchema,
  snapshot: LooseRecordSchema,
})

const ProjectCheckpointSnapshotSchema = z.object({
  roots: z.array(z.object({ root: RequiredStringSchema, commitId: RequiredStringSchema })),
})

const DesktopProjectRunChangesCaptureRequestSchema = withSession({
  checkpointId: RequiredStringSchema,
  before: ProjectCheckpointSnapshotSchema,
})

/** git 快照条目：文件模式 + 对象 id（sha1 40 位 / sha256 64 位）。 */
const ProjectCheckpointTreeEntrySchema = z
  .object({
    mode: z.string().regex(/^[0-7]{6}$/u),
    oid: z.string().regex(/^[0-9a-f]{40,64}$/u),
  })
  .nullable()

const DesktopProjectCheckpointPathRestoreRequestSchema = withSession({
  paths: z.array(
    z.object({
      root: RequiredStringSchema,
      path: RequiredStringSchema,
      expected: ProjectCheckpointTreeEntrySchema,
      target: ProjectCheckpointTreeEntrySchema,
    })
  ),
})

const SystemToolInstallRequestSchema = z.looseObject({
  suggestionId: RequiredStringSchema,
})

const DesktopProjectRootMutationRequestSchema = withSession({
  path: RequiredStringSchema,
  scope: z.literal('project').optional(),
  activate: z.boolean().optional(),
})

const DesktopProjectGitCommitRequestSchema = withSession({
  locale: z.string().optional(),
  message: z.string().optional(),
  paths: z.array(z.string()).optional(),
}).optional()

const DesktopProjectGitFileActionRequestSchema = withSession({
  action: z.enum(['discard', 'stage', 'unstage']),
  path: RequiredStringSchema,
})

const DesktopProjectGitSwitchBranchRequestSchema = withSession({
  branch: RequiredStringSchema,
  create: z.boolean().optional(),
  startPoint: z.string().optional(),
  locale: z.string().optional(),
})

const DesktopProjectGitCreateBranchRequestSchema = withSession({
  branch: RequiredStringSchema,
})

const DesktopProjectGitInitializeRepositoryRequestSchema = withSession({})

const DesktopProjectGitRemoteActionRequestSchema = withSession({
  action: z.enum(['fetch', 'update', 'upload']),
  githubToken: z.string().optional(),
  privateKeyPath: z.string().optional(),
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

const CloudFeedbackSubmissionSchema = z.looseObject({
  message: z.string().trim().min(1).max(10_000),
  appVersion: z.string().trim().min(1).max(100),
  platform: z.string().trim().min(1).max(200),
  evidencePackage: z.looseObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/\.zip$/iu),
    mediaType: z.literal('application/zip'),
    bytes: z
      .instanceof(Uint8Array)
      .refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= 60 * 1_024 * 1_024),
  }),
})

const IpcRequestArgSchemas = {
  [IpcChannel.AgentEngine_Probe]: single(AgentEngineProbeRequestSchema),
  [IpcChannel.App_CheckForUpdates]: EmptyArgsSchema,
  [IpcChannel.App_DownloadUpdate]: EmptyArgsSchema,
  [IpcChannel.App_RestartToUpdate]: EmptyArgsSchema,
  [IpcChannel.Account_SignIn]: single(CloudAccountSignInRequestSchema),
  [IpcChannel.Account_SignInGoogle]: single(CloudAccountGoogleSignInRequestSchema),
  [IpcChannel.Account_SignOut]: EmptyArgsSchema,
  [IpcChannel.Account_GetSnapshot]: EmptyArgsSchema,
  [IpcChannel.Account_GetRewards]: EmptyArgsSchema,
  [IpcChannel.Account_GetPublicModelCostCatalog]: EmptyArgsSchema,
  [IpcChannel.Account_UpdateManagedModelSelection]: single(
    z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._~:/-]*$/u)
  ),
  [IpcChannel.Account_SubmitFeedback]: single(CloudFeedbackSubmissionSchema),
  [IpcChannel.Account_OpenWebsitePage]: single(z.enum(['register', 'privacy-product-improvement'])),
  [IpcChannel.Account_OpenAccountPage]: single(z.enum(['manageDevices', 'credits'])),
  [IpcChannel.Chat_Send]: single(ChatSendRequestSchema),
  [IpcChannel.Chat_HookTaskFailed]: single(
    HookTaskSubmissionSchema.extend({
      error: RequiredStringSchema,
    })
  ),
  [IpcChannel.Chat_PersistSessionWorkspacePayloads]: single(
    ChatPersistSessionPayloadsRequestSchema
  ),
  [IpcChannel.Chat_PersistSessionWorkspacePayloadsSync]: single(
    ChatPersistSessionPayloadsRequestSchema
  ),
  [IpcChannel.Chat_StartBrowserPreviewStream]: single(ChatBrowserPreviewStreamRequestSchema),
  [IpcChannel.Chat_StopBrowserPreviewStream]: EmptyArgsSchema,
  [IpcChannel.Chat_SetTurnContextSourcePaused]: single(
    z.object({
      sessionId: RequiredStringSchema,
      space: z.enum(WorkspaceSpaceKindValues),
      sourceId: z.string().min(1).max(160),
      paused: z.boolean(),
    })
  ),
  [IpcChannel.Chat_TransferHandoffContext]: single(
    z.object({
      sourceSessionId: RequiredStringSchema,
      targetSessionId: RequiredStringSchema,
    })
  ),
  [IpcChannel.Memory_SetSessionCapture]: z.tuple([
    RequiredStringSchema,
    z.boolean().nullable(),
    z.enum(['capture', 'recall']).optional(),
  ]),
  [IpcChannel.Chat_ListActiveDirectives]: single(SessionRequestSchema),
  [IpcChannel.Chat_ArchiveActiveDirective]: single(
    withSession({ ids: z.array(RequiredStringSchema).min(1).max(8) })
  ),
  [IpcChannel.Chat_UpdateGoalLifecycle]: single(ChatUpdateGoalLifecycleRequestSchema),
  [IpcChannel.Chat_TaskApprovals]: single(SessionRequestSchema),
  [IpcChannel.Chat_RevokeTaskApproval]: single(
    z.object({ sessionId: RequiredStringSchema, id: RequiredStringSchema })
  ),
  [IpcChannel.Chat_GetGoalLifecycle]: single(SessionRequestSchema),
  [IpcChannel.ExternalAgent_GetStatus]: single(SessionRequestSchema),
  [IpcChannel.ExternalAgent_StartPairing]: single(ExternalAgentDeviceRequestSchema),
  [IpcChannel.ExternalAgent_Disconnect]: single(ExternalAgentDeviceRequestSchema),
  [IpcChannel.Chat_FlaggedTaskList]: single(SessionRequestSchema),
  [IpcChannel.Chat_FlaggedTaskListAll]: EmptyArgsSchema,
  [IpcChannel.Chat_FlaggedTaskListByRoot]: single(
    z.looseObject({ workspaceRoot: OptionalStringSchema })
  ),
  [IpcChannel.Chat_FlaggedTaskDetail]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskAccept]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskAcceptMany]: single(
    z.looseObject({ taskIds: z.array(RequiredStringSchema).max(200) })
  ),
  [IpcChannel.Chat_FlaggedTaskDismiss]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskRestore]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_GenerateSuggestions]: single(ChatGenerateSuggestionsRequestSchema),
  [IpcChannel.Chat_SaveSessionState]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_DeleteSessionState]: single(SessionRequestSchema),
  [IpcChannel.Chat_SaveSessionStateSync]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistry]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistrySync]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Config_Set]: tuple([ConfigKeySchema, LooseRecordSchema]),
  [IpcChannel.Config_GetModSettings]: EmptyArgsSchema,
  [IpcChannel.Config_PatchModSettings]: single(ModSettingsPatchRequestSchema),
  [IpcChannel.WebSearch_GetCredentialStatus]: EmptyArgsSchema,
  [IpcChannel.WebSearch_SetApiKey]: single(WebSearchSetApiKeyRequestSchema),
  [IpcChannel.MediaGeneration_GetCredentialStatus]: single(
    MediaGenerationCredentialStatusRequestSchema
  ),
  [IpcChannel.MediaGeneration_SetApiKey]: single(MediaGenerationSetApiKeyRequestSchema),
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
  [IpcChannel.Memory_ConsolidateNow]: EmptyArgsSchema,
  [IpcChannel.Memory_RebuildDerivedIndexes]: EmptyArgsSchema,
  [IpcChannel.Memory_ExcludeSession]: single(RequiredStringSchema),
  [IpcChannel.Project_AddRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.Project_CaptureCheckpoint]: single(DesktopProjectCheckpointCaptureRequestSchema),
  [IpcChannel.Project_CommitGitChanges]: optionalSingle(DesktopProjectGitCommitRequestSchema),
  [IpcChannel.Project_CreateGitBranch]: single(DesktopProjectGitCreateBranchRequestSchema),
  [IpcChannel.System_DeleteSession]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.System_DownloadOfficialMod]: single(
    z.object({ id: z.string().trim().min(1).max(160) })
  ),
  [IpcChannel.Project_DeleteCheckpoint]: single(DesktopProjectCheckpointDeleteRequestSchema),
  [IpcChannel.Project_CaptureRunChanges]: single(DesktopProjectRunChangesCaptureRequestSchema),
  [IpcChannel.Project_RestoreCheckpointPaths]: single(
    DesktopProjectCheckpointPathRestoreRequestSchema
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
  [IpcChannel.Project_PerformGitRemoteAction]: single(DesktopProjectGitRemoteActionRequestSchema),
  [IpcChannel.Project_PerformGitFileAction]: single(DesktopProjectGitFileActionRequestSchema),
  [IpcChannel.Project_InitializeGitRepository]: single(
    DesktopProjectGitInitializeRepositoryRequestSchema
  ),
  [IpcChannel.System_RefreshShellEnvironment]: EmptyArgsSchema,
  [IpcChannel.System_RelaunchApp]: optionalSingle(SystemRelaunchAppRequestSchema),
  [IpcChannel.Project_RemoveRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.Project_RescanDiscovery]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.Project_RestoreFileChange]: single(DesktopProjectFileChangeRequestSchema),
  [IpcChannel.Project_RestoreCheckpoint]: single(DesktopProjectCheckpointRestoreRequestSchema),
  [IpcChannel.System_RevealPath]: single(SystemPathActionRequestSchema),
  [IpcChannel.System_RevokeModPermission]: single(
    z.object({
      modId: RequiredStringSchema,
      permission: RequiredStringSchema,
    })
  ),
  [IpcChannel.Project_RollbackFileChange]: single(DesktopProjectFileChangeRequestSchema),
  [IpcChannel.Project_SetActiveRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.System_SetSystemWorkspaceActive]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.Project_SwitchGitBranch]: single(DesktopProjectGitSwitchBranchRequestSchema),
  [IpcChannel.System_TerminateBackgroundTask]: single(SystemBackgroundTaskTerminateRequestSchema),
  [IpcChannel.System_TerminateSessionBackgroundTasks]: optionalSingle(
    SystemSessionBackgroundTasksTerminateRequestSchema
  ),
  [IpcChannel.System_WriteLocalAttachmentFile]: single(SystemLocalAttachmentFileWriteRequestSchema),
  [IpcChannel.Project_ListDirectory]: single(WorkspaceProjectListDirectoryRequestSchema),
  [IpcChannel.Project_ReadFile]: single(WorkspaceProjectReadFileRequestSchema),
  [IpcChannel.Project_SearchEntries]: single(WorkspaceProjectSearchEntriesRequestSchema),
  [IpcChannel.Project_SearchContent]: single(WorkspaceProjectSearchContentRequestSchema),
  [IpcChannel.Project_SyncCodeGraph]: single(withSession({ projectRoot: RequiredStringSchema })),
  [IpcChannel.Project_RunCommand]: single(WorkspaceProjectRunCommandRequestSchema),
  [IpcChannel.Project_CancelCommand]: single(withSession({ runId: RequiredStringSchema.max(256) })),
  [IpcChannel.Project_GetCommandRun]: single(
    withSession({
      runId: RequiredStringSchema.max(256).optional(),
      afterSequence: z.number().int().nonnegative().optional(),
      acknowledgeSequence: z.number().int().nonnegative().optional(),
    })
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>

const IpcRequestArgSchemaRegistry = IpcRequestArgSchemas as Partial<
  Record<IpcRequestChannel, IpcRequestArgsSchema>
>

function formatValidationIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'unknown schema error'
  const path = isEmpty(issue.path) ? '<args>' : issue.path.join('.')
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
