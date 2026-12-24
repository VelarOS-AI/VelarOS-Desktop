import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import {
  isAuthorManifest,
  readAuthorFeature,
  type InstalledFeatureDefinition,
} from './AuthorFeatureManifest'

import type { SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { assertBilingualFeature } from '@velaros/ipc/feature-contract'
import { AppError } from '@velaros-ai/velaros/core/error'

import { FeatureDefinitionSchema } from '../../domain/rules/FeatureRules'
import { readFeatureOrigin } from './FeatureOrigin'

const MaximumDefinitionBytes = 1024 * 1024

/** 安装目录唯一持有能力定义，不另存启停状态或复制安装代次。 */
export async function readFeatureDefinition(
  record: SkillRecord
): Promise<InstalledFeatureDefinition> {
  const file = join(record.directory, 'feature.json')
  const target = await realpath(file)
  const inside = relative(await realpath(record.directory), target)
  if (
    inside === '..' ||
    inside.startsWith(`..${sep}`) ||
    isAbsolute(inside) ||
    (await stat(target)).size > MaximumDefinitionBytes
  )
    throw new AppError(
      'PERMISSION',
      'Feature definition escapes its package or exceeds the size limit'
    )
  const value: unknown = JSON.parse(await readFile(target, 'utf8'))
  const definition = isAuthorManifest(value)
    ? await readAuthorFeature(record.directory, value)
    : FeatureDefinitionSchema.parse(value)
  if (record.builtin) assertBilingualFeature(definition)
  if (definition.id !== record.manifest.name || definition.version !== record.manifest.version)
    throw new AppError('CONFLICT', 'Feature definition differs from the installed runtime package')
  if (isAuthorManifest(value)) {
    const { catalogId } = await readFeatureOrigin(record.directory)
    if (catalogId && catalogId !== definition.id)
      throw new AppError('CONFLICT', 'Feature origin differs from its installation')
    if (catalogId) return { ...definition, distributionId: catalogId }
  }
  return definition
}
