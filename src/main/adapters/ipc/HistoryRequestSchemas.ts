import {
  ChatFolderRegistryVersion,
  IpcChannel,
  type IpcRequestChannel,
  isChatSessionStateSaveSnapshot,
} from '@velaros/ipc'
import { z } from 'zod'

import {
  EmptyArgsSchema,
  LooseRecordSchema,
  OptionalNumberSchema,
  OptionalStringSchema,
  RequiredStringSchema,
  SessionRequestSchema,
  single,
  withSession,
} from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

const ChatSaveSessionStateRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
  snapshot: z.custom(isChatSessionStateSaveSnapshot),
})

const ChatSaveFolderRegistryRequestSchema = z.looseObject({
  snapshot: z.looseObject({
    version: z.literal(ChatFolderRegistryVersion),
    activeSessionId: z.string().min(1).nullable(),
    folders: z.array(LooseRecordSchema),
    updatedAt: z.number(),
  }),
})

export const HistoryIpcRequestArgSchemas = {
  [IpcChannel.Chat_SearchSessions]: single(
    z.object({ query: z.string(), limit: OptionalNumberSchema })
  ),
  [IpcChannel.Chat_LoadFolderRegistry]: EmptyArgsSchema,
  [IpcChannel.Chat_LoadAllSessionStates]: EmptyArgsSchema,
  [IpcChannel.Chat_LoadStartupSessionState]: EmptyArgsSchema,
  [IpcChannel.Chat_LoadWorkerThreadDetail]: single(withSession({ threadId: RequiredStringSchema })),
  [IpcChannel.Chat_LoadRunChangesPatch]: single(
    z.object({
      ref: RequiredStringSchema,
      root: RequiredStringSchema,
      path: RequiredStringSchema,
    })
  ),
  [IpcChannel.Chat_ForkSession]: single(withSession({ messageId: RequiredStringSchema })),
  [IpcChannel.Chat_LoadOlderMessages]: single(
    withSession({
      beforeIndex: z.number().int().nonnegative(),
      count: z.number().finite(),
      branchId: OptionalStringSchema,
    })
  ),
  [IpcChannel.Chat_SaveSessionState]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_DeleteSessionState]: single(SessionRequestSchema),
  [IpcChannel.Chat_GetSessionStoragePath]: single(SessionRequestSchema),
  [IpcChannel.Chat_SaveSessionStateSync]: single(ChatSaveSessionStateRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistry]: single(ChatSaveFolderRegistryRequestSchema),
  [IpcChannel.Chat_SaveFolderRegistrySync]: single(ChatSaveFolderRegistryRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
