import { IpcChannel, type IpcRequestArgs, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { isEmpty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { AssistanceIpcRequestArgSchemas } from '../../domain/rules/AssistanceRules'
import { AttachmentsIpcRequestArgSchemas } from '../../domain/rules/AttachmentsRules'
import { BackgroundTasksIpcRequestArgSchemas } from '../../domain/rules/BackgroundTasksRules'
import { ConfigIpcRequestArgSchemas } from '../../domain/rules/ConfigSchema'
import { MemoryIpcRequestArgSchemas } from '../../domain/rules/MemoryRules'
import { ProjectFilesIpcRequestArgSchemas } from '../../domain/rules/ProjectFilesRules'
import { UpdatesIpcRequestArgSchemas } from '../../domain/rules/UpdatesRules'
import { WorkspaceIpcRequestArgSchemas } from '../../domain/rules/WorkspacesRules'

import { AccountIpcRequestArgSchemas } from './AccountRequestSchemas'
import { ChatIpcRequestArgSchemas } from './ChatRequestSchemas'
import { FeatureIpcRequestArgSchemas } from './FeatureRequestSchemas'
import { HistoryIpcRequestArgSchemas } from './HistoryRequestSchemas'
import { PeopleIpcRequestArgSchemas } from './PeopleRequestSchemas'
import { PermissionIpcRequestArgSchemas } from './PermissionRequestSchemas'
import { EmptyArgsSchema, OptionalStringSchema, single, withSession } from './schemaPrimitives'
import { HighRiskRendererIpcChannels } from './senderPolicy'
import { TeamIpcRequestArgSchemas } from './TeamRequestSchemas'
import type { IpcRequestArgsSchema } from './types'

const IpcRequestArgSchemas = {
  ...UpdatesIpcRequestArgSchemas,
  ...AccountIpcRequestArgSchemas,
  ...ChatIpcRequestArgSchemas,
  ...HistoryIpcRequestArgSchemas,
  [IpcChannel.Chat_StartBrowserPreviewStream]: single(
    withSession({
      browserScopeId: OptionalStringSchema,
      maxWidth: z.number().int().min(240).max(1_280).optional(),
      quality: z.number().int().min(35).max(90).optional(),
    })
  ),
  [IpcChannel.Chat_StopBrowserPreviewStream]: EmptyArgsSchema,
  [IpcChannel.Browser_SetWorkspaceVisibility]: single(withSession({ visible: z.boolean() })),
  ...AssistanceIpcRequestArgSchemas,
  ...ConfigIpcRequestArgSchemas,
  [IpcChannel.System_PickDirectory]: EmptyArgsSchema,
  [IpcChannel.Project_CreateDirectory]: single(z.object({ name: z.string() })),
  ...WorkspaceIpcRequestArgSchemas,
  ...ProjectFilesIpcRequestArgSchemas,
  ...BackgroundTasksIpcRequestArgSchemas,
  ...MemoryIpcRequestArgSchemas,
  ...PeopleIpcRequestArgSchemas,
  ...TeamIpcRequestArgSchemas,
  ...FeatureIpcRequestArgSchemas,
  ...PermissionIpcRequestArgSchemas,
  ...AttachmentsIpcRequestArgSchemas,
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>

const IpcRequestArgSchemaRegistry = IpcRequestArgSchemas as Partial<
  Record<IpcRequestChannel, IpcRequestArgsSchema>
>

/** 提取第一条参数校验失败位置。 */
function formatValidationIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'unknown schema error'
  const path = isEmpty(issue.path) ? '<args>' : issue.path.join('.')
  return `${path}: ${issue.message}`
}

/** 按通道校验参数；高风险通道必须有 schema。 */
export function validateIpcRequestArgs<C extends IpcRequestChannel>(
  channel: C,
  args: IpcRequestArgs<C>
): IpcRequestArgs<C> {
  const schema = IpcRequestArgSchemaRegistry[channel]
  if (!schema) {
    if (HighRiskRendererIpcChannels.has(channel)) {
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
