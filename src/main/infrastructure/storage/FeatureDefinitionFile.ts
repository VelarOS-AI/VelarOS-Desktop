import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import type { FeatureDefinition } from '@velaros/ipc'

import type { SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { AppError } from '@velaros-ai/velaros/core/error'

import { FeatureDefinitionSchema } from '../../domain/rules/FeatureRules'

const MaximumDefinitionBytes = 1024 * 1024

/** 安装目录唯一持有能力定义，不另存启停状态或复制安装代次。 */
export async function readFeatureDefinition(record: SkillRecord): Promise<FeatureDefinition> {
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
  const definition = FeatureDefinitionSchema.parse(JSON.parse(await readFile(target, 'utf8')))
  if (definition.id !== record.manifest.name || definition.version !== record.manifest.version)
    throw new AppError('CONFLICT', 'Feature definition differs from the installed runtime package')
  return definition
}
