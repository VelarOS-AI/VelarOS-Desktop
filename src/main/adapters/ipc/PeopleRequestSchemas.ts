// 人员与模板的 IPC 输入在进入应用服务前校验，不开放人员身份编辑。
import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

import {
  PersonIdSchema,
  PersonCloneRequestSchema,
  PersonCreateRequestSchema,
  PersonDeleteRequestSchema,
  PersonUpdateRequestSchema,
  PersonTemplateImportRequestSchema,
} from '../../domain/rules/PeopleRules'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

export const PeopleIpcRequestArgSchemas = {
  [IpcChannel.People_List]: EmptyArgsSchema,
  [IpcChannel.People_ListTemplates]: EmptyArgsSchema,
  [IpcChannel.People_ListImportedTemplates]: EmptyArgsSchema,
  [IpcChannel.People_ImportTemplate]: single(PersonTemplateImportRequestSchema),
  [IpcChannel.People_Skills]: single(PersonIdSchema),
  [IpcChannel.People_Clone]: single(PersonCloneRequestSchema),
  [IpcChannel.People_Update]: single(PersonUpdateRequestSchema),
  [IpcChannel.People_Delete]: single(PersonDeleteRequestSchema),
  [IpcChannel.People_Create]: single(PersonCreateRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
