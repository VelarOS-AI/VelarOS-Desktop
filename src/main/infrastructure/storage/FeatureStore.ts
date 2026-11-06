import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

import type { FeatureDefinition } from '@velaros/ipc'
import { load } from 'js-yaml'
import { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ExclusiveSqliteLockApi } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'
import type { SkillRecord } from '@velaros-ai/velaros/skills/contracts'

import {
  BuiltinFeatureNames,
  CodexSkillMetadataSchema,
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
    try {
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
    } catch (error) {
      if (!z.object({ code: z.literal('ENOENT') }).safeParse(error).success) throw error
      const codex = await this.codexMetadata(record.directory)
      return FeatureDefinitionSchema.parse({
        schemaVersion: 1,
        id: record.manifest.name,
        name:
          codex?.interface?.display_name ??
          (record.builtin ? BuiltinFeatureNames[record.manifest.name] : null) ??
          record.manifest.name.replace(/^@velaros-ai\/skill-/u, ''),
        description: codex?.interface?.short_description ?? record.manifest.description,
        version: record.manifest.version,
        instructions: record.manifest.contribution.instructions,
        source: codex ? 'codex' : 'legacy',
        prompt: codex?.interface?.default_prompt ?? '',
        implicit: codex?.policy?.allow_implicit_invocation ?? true,
        toolDependencies: codex?.dependencies?.tools?.map((tool) => JSON.stringify(tool)) ?? [],
        diagnostics: codex?.dependencies?.tools?.length
          ? ['Codex tool dependencies require matching configured host tools.']
          : [],
      })
    }
  }

  private async codexMetadata(
    directory: string
  ): Promise<Nullable<z.infer<typeof CodexSkillMetadataSchema>>> {
    try {
      const path = await realpath(join(directory, 'agents', 'openai.yaml'))
      const inside = relative(await realpath(directory), path)
      if (
        inside === '..' ||
        inside.startsWith(`..${sep}`) ||
        isAbsolute(inside) ||
        (await stat(path)).size > 1024 * 1024
      )
        throw new AppError(
          'PERMISSION',
          'Codex metadata escapes its package or exceeds the size limit'
        )
      return CodexSkillMetadataSchema.parse(load(await readFile(path, 'utf8')))
    } catch (error) {
      if (z.object({ code: z.literal('ENOENT') }).safeParse(error).success) return null
      throw error
    }
  }

  /** 旧实例的后台任务可能仍引用迁移前资源；有疑点时保留旧归档。 */
  public async hasLegacyUsers(): Promise<boolean> {
    const leases = join(dirname(this.directory), 'skills', 'leases')
    try {
      for (const file of await readdir(leases)) {
        const lease = z
          .object({ pid: z.number().int().positive() })
          .passthrough()
          .parse(JSON.parse(await readFile(join(leases, file), 'utf8')))
        if (lease.pid === process.pid) continue
        try {
          process.kill(lease.pid, 0)
          return true
        } catch (error) {
          if (!z.object({ code: z.literal('ESRCH') }).safeParse(error).success) {
            Log.tag('FeatureStore').warn('无法检查旧实例，保留旧归档', error)
            return true
          }
        }
      }
      return false
    } catch (error) {
      if (z.object({ code: z.literal('ENOENT') }).safeParse(error).success) return false
      Log.tag('FeatureStore').warn('无法确认旧实例是否仍持有资源，保留旧归档', error)
      return true
    }
  }
}
