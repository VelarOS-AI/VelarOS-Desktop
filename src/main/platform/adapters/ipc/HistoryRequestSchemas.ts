import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from './types'
import { z } from 'zod'
import {
  LooseRecordSchema,
  OptionalNumberSchema,
  OptionalStringSchema,
  RequiredStringSchema,
  SessionRequestSchema,
  UnknownRecordSchema,
  EmptyArgsSchema,
  single,
  withSession,
} from './schemaPrimitives'

export const ChatSessionPayloadSnapshotSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  userMessages: UnknownRecordSchema,
  assistantMessages: UnknownRecordSchema,
  toolResults: UnknownRecordSchema,
  widgetArtifacts: UnknownRecordSchema.optional(),
})

export const ChatPersistSessionPayloadsRequestSchema = z.looseObject({
  sessions: z.array(ChatSessionPayloadSnapshotSchema),
})

export const ChatSaveSessionStateRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  snapshot: LooseRecordSchema.nullish(),
})

export const ChatSaveFolderRegistryRequestSchema = z.looseObject({
  snapshot: z.looseObject({
    version: z.number(),
    activeFolderId: z.string(),
    folders: z.array(LooseRecordSchema),
    updatedAt: z.number(),
  }),
})

export const HistoryIpcRequestArgSchemas = {
  [IpcChannel.Chat_PersistSessionWorkspacePayloads]: single(
    ChatPersistSessionPayloadsRequestSchema
  ),
  [IpcChannel.Chat_PersistSessionWorkspacePayloadsSync]: single(
    ChatPersistSessionPayloadsRequestSchema
  ),
  [IpcChannel.Chat_SearchSessions]: single(
    z.object({ query: z.string(), limit: OptionalNumberSchema })
  ),
  [IpcChannel.Chat_LoadFolderRegistry]: EmptyArgsSchema,
  [IpcChannel.Chat_LoadAllSessionStates]: EmptyArgsSchema,
  [IpcChannel.Chat_LoadStartupSessionState]: EmptyArgsSchema,
  [IpcChannel.Chat_LoadSessionWorkspacePayloads]: single(SessionRequestSchema),
  [IpcChannel.Chat_LoadWorkerThreadDetail]: single(withSession({ threadId: RequiredStringSchema })),
  [IpcChannel.Chat_LoadOlderMessages]: single(
    withSession({
      beforeIndex: z.number().int().nonnegative(),
      count: z.number().finite(),
      branchId: OptionalStringSchema,
    })
  ),
  [IpcChannel.Chat_SaveSessionState]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_DeleteSessionState]: single(SessionRequestSchema),
  [IpcChannel.Chat_SaveSessionStateSync]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistry]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistrySync]: single(ChatSaveFolderRegistryRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
