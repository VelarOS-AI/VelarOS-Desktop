import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { AppError } from '@velaros-ai/velaros/core/error'
import { z } from 'zod'

import { AuthorDistributionId } from '../../domain/rules/PluginRules'

const Origin = z.object({
  source: z.string().min(1).max(8192),
  catalogId: AuthorDistributionId.optional(),
})

/** 此文件在暂存阶段由宿主覆盖，用于区分本机文件和获准发布的同名包。 */
export async function readFeatureOrigin(directory: string) {
  const file = join(directory, 'feature-import.json')
  const stat = await lstat(file)
  if (!stat.isFile() || stat.size > 32 * 1024)
    throw new AppError('VALIDATION', 'Invalid Feature installation origin')
  return Origin.parse(JSON.parse(await readFile(file, 'utf8')))
}
