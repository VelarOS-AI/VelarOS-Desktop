// 本机数据目录的记忆身份独立于登录与执行会话。
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { writeFileOnceSync } from '@velaros-ai/velaros/core/utils/FilePersistence'

const MissingFileSchema = z.object({ code: z.literal('ENOENT') })
const ProfileIdSchema = z.string().trim().pipe(z.uuid())

export function memoryProfileId(root: string): string {
  const path = join(root, 'profile-id')
  try {
    return ProfileIdSchema.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (!MissingFileSchema.safeParse(error).success) throw error
  }
  const id = randomUUID()
  if (writeFileOnceSync(path, id)) return id
  return ProfileIdSchema.parse(readFileSync(path, 'utf8'))
}
