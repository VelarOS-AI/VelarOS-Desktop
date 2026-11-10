// 人员与模板的 IPC 输入在进入应用服务前校验，不开放人员身份编辑。
import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

import {
  PersonCloneRequestSchema,
  PersonCreateRequestSchema,
  PersonTemplateSaveRequestSchema,
} from '../../domain/rules/PeopleRules'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

export const PeopleIpcRequestArgSchemas = {
  [IpcChannel.People_GetCatalog]: EmptyArgsSchema,
  [IpcChannel.People_Create]: single(PersonCreateRequestSchema),
  [IpcChannel.People_SaveTemplate]: single(PersonTemplateSaveRequestSchema),
  [IpcChannel.People_Clone]: single(PersonCloneRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
