/** 本机人员只增存储；串行准备并原子发布，拒绝覆盖无法读取的原件。 */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Person, PersonTemplate } from '@velaros/ipc'
import { z } from 'zod'

import { stringifyPretty } from '@velaros-ai/velaros/core'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import { userFacingError } from '@shared/UserFacingError'

import {
  createPersonConfigurationSnapshot,
  PeopleStateSchema,
  PeopleStorageLimits,
  PersonSchema,
} from '../../domain/rules/PeopleRules'

import { SnapshotWriteBatch } from './SnapshotWriteBatch'

type PeopleState = z.infer<typeof PeopleStateSchema>
const MissingFileSchema = z.object({ code: z.literal('ENOENT') })

/** 由应用数据根的单进程锁保护；本实例队列保证本机目录的读改写顺序。 */
export class PeopleStore {
  private readonly queue = createKeyedSerialQueue()

  public constructor(private readonly directory: string) {}

  public async list(): Promise<readonly Person[]> {
    return this.queue.run(this.directory, async () => {
      const state = await this.read()
      return Object.freeze(state.people.map(createPersonSnapshot))
    })
  }

  public async create(
    name: string,
    template: Pick<
      PersonTemplate,
      'id' | 'version' | 'name' | 'description' | 'tags' | 'configuration'
    >
  ): Promise<Person> {
    // 排队前取得独立快照，调用方之后的修改不影响这次创建。
    const person = createPersonSnapshot(
      PersonSchema.parse({
        id: randomUUID(),
        name,
        specialty: template.name,
        description: template.description,
        tags: template.tags,
        templateId: template.id,
        templateVersion: template.version,
        createdAt: Date.now(),
        configuration: template.configuration,
      })
    )
    await this.queue.run(this.directory, async () => {
      const state = await this.read()
      const next = PeopleStateSchema.safeParse({ ...state, people: [...state.people, person] })
      if (
        !next.success ||
        Buffer.byteLength(stringifyPretty(next.data)) > PeopleStorageLimits.bytes
      )
        throw userFacingError('LIMIT', 'People catalog exceeds its storage limits.', {
          key: 'errors.people.storageInvalid',
        })
      await mkdir(this.directory, { recursive: true })
      await this.assertDirectory()
      const batch = new SnapshotWriteBatch()
      try {
        await batch.stageJson(join(this.directory, 'people.json'), next.data)
        batch.commit()
      } finally {
        batch.dispose()
      }
    })
    return person
  }

  private async assertDirectory(): Promise<void> {
    const metadata = await lstat(this.directory)
    if (!metadata.isDirectory())
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'People storage path is not a regular directory.',
        {
          key: 'errors.people.storageInvalid',
        }
      )
  }

  private async read(): Promise<PeopleState> {
    try {
      await this.assertDirectory()
      const file = join(this.directory, 'people.json')
      const metadata = await lstat(file)
      if (!metadata.isFile() || metadata.size > PeopleStorageLimits.bytes)
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'People catalog is not a bounded regular file.',
          {
            key: 'errors.people.storageInvalid',
          }
        )
      const raw = await readFile(file, 'utf8')
      if (Buffer.byteLength(raw) > PeopleStorageLimits.bytes)
        throw userFacingError('STORAGE_READ_FAILED', 'People catalog exceeds its read limit.', {
          key: 'errors.people.storageInvalid',
        })
      const state = PeopleStateSchema.safeParse(JSON.parse(raw) as unknown)
      if (!state.success)
        throw userFacingError('STORAGE_READ_FAILED', 'People catalog schema is invalid.', {
          key: 'errors.people.storageInvalid',
        })
      return state.data
    } catch (error) {
      if (MissingFileSchema.safeParse(error).success) return { version: 4, people: [] }
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'People catalog could not be read; the original file has been preserved.',
        { key: 'errors.people.storageInvalid' },
        { cause: error }
      )
    }
  }
}

function createPersonSnapshot(person: Person): Person {
  return Object.freeze({
    ...person,
    tags: Object.freeze([...person.tags]),
    configuration: createPersonConfigurationSnapshot(person.configuration),
  })
}
