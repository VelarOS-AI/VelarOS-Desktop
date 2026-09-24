import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { z } from 'zod'
import { IpcChannel, type IpcRequestArgs, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from './types'
import { HighRiskRendererIpcChannels } from './senderPolicy'
import { EngineIpcRequestArgSchemas } from '../../../../agent-engines/main/runtime/requestSchemas'
import { UpdatesIpcRequestArgSchemas } from '../../domain/rules/UpdatesRules'
import { AccountIpcRequestArgSchemas } from './AccountRequestSchemas'
import { ChatIpcRequestArgSchemas } from './ChatRequestSchemas'
import { HistoryIpcRequestArgSchemas } from './HistoryRequestSchemas'
import { MemoryIpcRequestArgSchemas } from '../../../../mods/memory/main/requestSchemas'
import { ExternalIpcRequestArgSchemas } from '../../../../plugins/chatgpt/main/runtime/requestSchemas'
import { FlaggedIpcRequestArgSchemas } from '../../../../mods/flagged-tasks/main/runtime/requestSchemas'
import { AssistanceIpcRequestArgSchemas } from '../../domain/rules/AssistanceRules'
import { ConfigIpcRequestArgSchemas } from '../../domain/rules/ConfigSchema'
import { WebSearchIpcRequestArgSchemas } from '../../../../mods/web-search/main/requestSchemas'
import { MediaIpcRequestArgSchemas } from '../../../../mods/image-generation/shared/main/requestSchemas'
import { SchedulerIpcRequestArgSchemas } from '../../../../mods/scheduled-tasks/main/runtime/requestSchemas'
import { StorageIpcRequestArgSchemas } from '../../domain/rules/StorageRules'
import { EmptyArgsSchema, OptionalStringSchema, optionalSingle, single, withSession } from './schemaPrimitives'
import { WorkspaceIpcRequestArgSchemas } from '../../domain/rules/WorkspacesRules'
import { ProjectIpcRequestArgSchemas } from '../../../../mods/project/main/requestSchemas'
import { ResourcesIpcRequestArgSchemas } from '../../../kernel/requestSchemas'
import { SystemIpcRequestArgSchemas } from '../../../../mods/system/main/requestSchemas'
import { PermissionsIpcRequestArgSchemas } from '../../domain/rules/PermissionsRules'
import { SpeechIpcRequestArgSchemas } from '../../domain/rules/SpeechRules'
import { AttachmentsIpcRequestArgSchemas } from '../../domain/rules/AttachmentsRules'

const IpcRequestArgSchemas = {
  ...EngineIpcRequestArgSchemas,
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
  ...MemoryIpcRequestArgSchemas,
  ...ExternalIpcRequestArgSchemas,
  ...FlaggedIpcRequestArgSchemas,
  ...AssistanceIpcRequestArgSchemas,
  ...ConfigIpcRequestArgSchemas,
  ...WebSearchIpcRequestArgSchemas,
  ...MediaIpcRequestArgSchemas,
  ...SchedulerIpcRequestArgSchemas,
  ...StorageIpcRequestArgSchemas,
  [IpcChannel.Development_GetWorkspaceRoot]: EmptyArgsSchema,
  [IpcChannel.System_CaptureWindow]: EmptyArgsSchema,
  [IpcChannel.System_PickDirectory]: EmptyArgsSchema,
  [IpcChannel.System_RelaunchApp]: optionalSingle(
    z.looseObject({ reason: OptionalStringSchema }).optional()
  ),
  ...WorkspaceIpcRequestArgSchemas,
  ...ProjectIpcRequestArgSchemas,
  ...ResourcesIpcRequestArgSchemas,
  ...SystemIpcRequestArgSchemas,
  ...PermissionsIpcRequestArgSchemas,
  ...SpeechIpcRequestArgSchemas,
  ...AttachmentsIpcRequestArgSchemas,
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>

export const IpcRequestArgSchemaRegistry = IpcRequestArgSchemas as Partial<
  Record<IpcRequestChannel, IpcRequestArgsSchema>
>

/** 提取第一条参数校验失败位置。 */
export function formatValidationIssue(error: z.ZodError): string {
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
