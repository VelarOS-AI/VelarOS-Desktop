import { isAbsolute } from 'node:path'

import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { SkillLimits } from '@velaros-ai/velaros/skills/contracts'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

const SkillName = z.string().min(1).max(214)
const Grants = z.array(z.string().regex(/^skill:[a-z][a-z0-9-]*$/u)).max(SkillLimits.capabilities)

/** 安装路径、请求身份和权限变更在可信 IPC 边界统一校验。 */
export const SkillIpcRequestArgSchemas = {
  [IpcChannel.Skills_List]: EmptyArgsSchema,
  [IpcChannel.Skills_Install]: single(
    z
      .object({
        directory: z.string().min(1).max(4096).refine(isAbsolute),
        requestId: z.string().uuid(),
        enabled: z.boolean().optional(),
        grants: Grants.optional(),
        allowDependencyScripts: z.boolean().optional(),
      })
      .strict()
  ),
  [IpcChannel.Skills_Configure]: single(
    z.object({ name: SkillName, enabled: z.boolean(), grants: Grants }).strict()
  ),
  [IpcChannel.Skills_Remove]: single(z.object({ name: SkillName }).strict()),
  [IpcChannel.Skills_CancelInstall]: single(z.object({ requestId: z.string().uuid() }).strict()),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
