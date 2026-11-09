import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import type { FeatureDefinition } from '@velaros/ipc'
import { z } from 'zod'

import type { SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ExclusiveSqliteLockApi } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

import {
  FeatureDefinitionSchema,
  type FeatureState,
  FeatureStateSchema,
} from '../../domain/rules/FeatureRules'

/** 不可变安装包拥有清单，状态文件只保存启停与授权代次，不复制安装版本索引。 */
export class FeatureStore {
  public constructor(
    private readonly directory: string,
    private readonly lock: ExclusiveSqliteLockApi
  ) {}

  public async read(): Promise<FeatureState> {
    try {
      return FeatureStateSchema.parse(
        JSON.parse(await readFile(join(this.directory, 'state.json'), 'utf8'))
      )
    } catch (error) {
      if (z.object({ code: z.literal('ENOENT') }).safeParse(error).success)
        return { version: 1, features: {} }
      throw error
    }
  }

  public async setEnabled(id: string, enabled: boolean): Promise<void> {
    await mkdir(this.directory, { recursive: true })
    if (!this.lock.acquire())
      throw new AppError('CONFLICT', 'Another process is changing Feature state')
    try {
      const current = await this.read()
      if ((current.features[id]?.enabled ?? true) === enabled) return
      await writeJsonFileAtomically(join(this.directory, 'state.json'), {
        ...current,
        features: { ...current.features, [id]: { enabled, activation: randomUUID() } },
      })
    } finally {
      this.lock.release()
    }
  }

  public generation(record: SkillRecord, state: FeatureState): string {
    const activation = state.features[record.manifest.name]?.activation
    if (!activation) return record.generation
    const hash = createHash('sha256').update(`${record.generation}:${activation}`).digest('hex')
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
  }

  public async definition(record: SkillRecord): Promise<FeatureDefinition> {
    const file = join(record.directory, 'feature.json')

    const target = await realpath(file)
    const inside = relative(await realpath(record.directory), target)
    if (
      inside === '..' ||
      inside.startsWith(`..${sep}`) ||
      isAbsolute(inside) ||
      (await stat(target)).size > 1024 * 1024
    )
      throw new AppError(
        'PERMISSION',
        'Feature definition escapes its package or exceeds the size limit'
      )
    const definition = FeatureDefinitionSchema.parse(JSON.parse(await readFile(target, 'utf8')))
    if (definition.id !== record.manifest.name || definition.version !== record.manifest.version)
      throw new AppError(
        'CONFLICT',
        'Feature definition differs from the installed runtime package'
      )
    return definition
  }
}
