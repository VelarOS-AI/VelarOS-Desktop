import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import {
  LooseRecordSchema,
  OptionalStringSchema,
  RequiredStringSchema,
  OptionalSessionRequestSchema,
  optionalSingle,
  single,
  withSession,
} from '../../../main/platform/adapters/ipc/schemaPrimitives'

export const WorkspaceProjectListDirectoryRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  path: z.string().optional(),
  includeHidden: z.boolean().optional(),
  limit: z.number().positive().optional(),
})

export const WorkspaceProjectReadFileRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  path: RequiredStringSchema,
  maxChars: z.number().positive().optional(),
})

export const WorkspaceProjectSearchEntriesRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  query: z.string(),
  path: z.string().optional(),
  includeHidden: z.boolean().optional(),
  limit: z.number().positive().optional(),
  maxDepth: z.number().nonnegative().optional(),
})

export const WorkspaceProjectSearchContentRequestSchema = withSession({
  projectRoot: RequiredStringSchema,
  query: z.string(),
  path: z.string().optional(),
  includeHidden: z.boolean().optional(),
  limit: z.number().positive().optional(),
  maxDepth: z.number().nonnegative().optional(),
  maxResultsPerFile: z.number().positive().optional(),
})

export const WorkspaceProjectRunCommandRequestSchema = withSession({
  projectRoot: RequiredStringSchema.optional(),
  command: RequiredStringSchema,
  runId: RequiredStringSchema.max(256).optional(),
  cwd: z.string().optional(),
  timeoutMs: z.number().positive().optional(),
  maxOutputChars: z.number().positive().optional(),
})

export const DesktopProjectFileChangeRequestSchema = withSession({
  changeId: RequiredStringSchema,
  path: z.string().optional(),
})

export const DesktopProjectCheckpointCaptureRequestSchema = withSession({
  checkpointId: RequiredStringSchema,
  label: z.string().optional(),
  rootPath: OptionalStringSchema,
  openRun: z.boolean().optional(),
})

export const DesktopProjectCheckpointRestoreRequestSchema = withSession({
  snapshot: LooseRecordSchema,
})

export const DesktopProjectCheckpointDeleteRequestSchema = withSession({
  checkpointId: RequiredStringSchema,
  snapshot: LooseRecordSchema,
})

const ProjectCheckpointSnapshotSchema = z.object({
  roots: z.array(z.object({ root: RequiredStringSchema, commitId: RequiredStringSchema })),
})

export const DesktopProjectRunChangesCaptureRequestSchema = withSession({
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

export const DesktopProjectCheckpointPathRestoreRequestSchema = withSession({
  paths: z.array(
    z.object({
      root: RequiredStringSchema,
      path: RequiredStringSchema,
      expected: ProjectCheckpointTreeEntrySchema,
      target: ProjectCheckpointTreeEntrySchema,
    })
  ),
})

export const DesktopProjectGitCommitRequestSchema = withSession({
  locale: z.string().optional(),
  message: z.string().optional(),
  paths: z.array(z.string()).optional(),
}).optional()

export const DesktopProjectGitFileActionRequestSchema = withSession({
  action: z.enum(['discard', 'stage', 'unstage']),
  path: RequiredStringSchema,
})

export const DesktopProjectGitSwitchBranchRequestSchema = withSession({
  branch: RequiredStringSchema,
  create: z.boolean().optional(),
  startPoint: z.string().optional(),
  locale: z.string().optional(),
})

export const DesktopProjectGitCreateBranchRequestSchema = withSession({
  branch: RequiredStringSchema,
})

export const DesktopProjectGitInitializeRepositoryRequestSchema = withSession({})

export const DesktopProjectGitRemoteActionRequestSchema = withSession({
  action: z.enum(['fetch', 'update', 'upload']),
  githubToken: z.string().optional(),
  privateKeyPath: z.string().optional(),
})

export const ProjectIpcRequestArgSchemas = {
  [IpcChannel.Project_CaptureCheckpoint]: single(DesktopProjectCheckpointCaptureRequestSchema),
  [IpcChannel.Project_CommitGitChanges]: optionalSingle(DesktopProjectGitCommitRequestSchema),
  [IpcChannel.Project_CreateGitBranch]: single(DesktopProjectGitCreateBranchRequestSchema),
  [IpcChannel.Project_DeleteCheckpoint]: single(DesktopProjectCheckpointDeleteRequestSchema),
  [IpcChannel.Project_CaptureRunChanges]: single(DesktopProjectRunChangesCaptureRequestSchema),
  [IpcChannel.Project_RestoreCheckpointPaths]: single(
    DesktopProjectCheckpointPathRestoreRequestSchema
  ),
  [IpcChannel.Project_PerformGitRemoteAction]: single(DesktopProjectGitRemoteActionRequestSchema),
  [IpcChannel.Project_PerformGitFileAction]: single(DesktopProjectGitFileActionRequestSchema),
  [IpcChannel.Project_InitializeGitRepository]: single(
    DesktopProjectGitInitializeRepositoryRequestSchema
  ),
  [IpcChannel.Project_RescanDiscovery]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.Project_RestoreFileChange]: single(DesktopProjectFileChangeRequestSchema),
  [IpcChannel.Project_RestoreCheckpoint]: single(DesktopProjectCheckpointRestoreRequestSchema),
  [IpcChannel.Project_RollbackFileChange]: single(DesktopProjectFileChangeRequestSchema),
  [IpcChannel.Project_SwitchGitBranch]: single(DesktopProjectGitSwitchBranchRequestSchema),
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
