import { isAbsolute, relative, resolve, sep } from 'node:path'

import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { isEmpty } from '@velaros-ai/core'

import {
  OptionalSessionRequestSchema,
  optionalSingle,
  RequiredStringSchema,
  single,
  withSession,
} from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'

/** 词法路径范围判断；真实文件读写边界由相应执行能力校验。 */
export function isSameOrChild(parentPath: string, childPath: string): boolean {
  const value = relative(resolve(parentPath), resolve(childPath))
  return isEmpty(value) || (value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value))
}

/** 合并并规范化工作区根。 */
export function mergeRoots(roots: string[], nextRootPath: string): string[] {
  return [...roots.map((rootPath) => resolve(rootPath)), nextRootPath].filter(
    (rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index
  )
}

const DesktopProjectRootMutationRequestSchema = withSession({
  path: RequiredStringSchema,
  scope: z.literal('project').optional(),
  activate: z.boolean().optional(),
})

const SystemPathActionRequestSchema = withSession({ path: RequiredStringSchema })

export const WorkspaceIpcRequestArgSchemas = {
  [IpcChannel.Project_AddRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.System_DeleteSession]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.Project_RemoveRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.Project_SetActiveRoot]: single(DesktopProjectRootMutationRequestSchema),
  [IpcChannel.System_SetSystemWorkspaceActive]: optionalSingle(OptionalSessionRequestSchema),
  [IpcChannel.System_OpenPath]: single(SystemPathActionRequestSchema),
  [IpcChannel.System_RevealPath]: single(SystemPathActionRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
