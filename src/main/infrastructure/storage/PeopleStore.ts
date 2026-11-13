/** 账号隔离的人员只增存储；串行准备并原子发布，拒绝覆盖无法读取的原件。 */
import { createHash, randomUUID } from 'node:crypto'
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

interface PeopleAccountPath {
  accountHash: string
  directory: string
  file: string
}

type PeopleState = z.infer<typeof PeopleStateSchema>
const MissingFileSchema = z.object({ code: z.literal('ENOENT') })

/** 由应用数据根的单进程锁保护；本实例队列保证同账号的读改写顺序。 */
export class PeopleStore {
  private readonly queue = createKeyedSerialQueue()

  public constructor(private readonly directory: string) {}

  public async list(account: string, assertCurrent: () => void): Promise<readonly Person[]> {
    const scope = this.accountPath(account)
    const people = await this.queue.run(scope.accountHash, async () => {
      assertCurrent()
      const state = await this.read(scope, assertCurrent)
      assertCurrent()
      return Object.freeze(state.people.map(createPersonSnapshot))
    })
    assertCurrent()
    return people
  }

  public async create(
    account: string,
    name: string,
    template: Pick<
      PersonTemplate,
      'id' | 'version' | 'name' | 'description' | 'tags' | 'configuration'
    >,
    assertCurrent: () => void
  ): Promise<Person> {
    assertCurrent()
    const scope = this.accountPath(account)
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
    await this.queue.run(scope.accountHash, async () => {
      assertCurrent()
      const state = await this.read(scope, assertCurrent)
      assertCurrent()
      const next = PeopleStateSchema.safeParse({ ...state, people: [...state.people, person] })
      if (
        !next.success ||
        Buffer.byteLength(stringifyPretty(next.data)) > PeopleStorageLimits.bytes
      )
        throw userFacingError('LIMIT', 'People catalog exceeds its storage limits.', {
          key: 'errors.people.storageInvalid',
        })
      await mkdir(scope.directory, { recursive: true })
      assertCurrent()
      await this.assertDirectory(scope, assertCurrent)
      assertCurrent()
      const batch = new SnapshotWriteBatch()
      try {
        await batch.stageJson(scope.file, next.data)
        // 核验与同步发布之间不让出执行权，失效请求只清理自己的暂存文件。
        assertCurrent()
        batch.commit()
      } finally {
        batch.dispose()
      }
    })
    assertCurrent()
    return person
  }

  private accountPath(account: string): PeopleAccountPath {
    const accountHash = createHash('sha256').update(account).digest('hex')
    const directory = join(this.directory, accountHash)
    return { accountHash, directory, file: join(directory, 'people.json') }
  }

  private async assertDirectory(
    scope: PeopleAccountPath,
    assertCurrent: () => void
  ): Promise<void> {
    const metadata = await lstat(scope.directory)
    assertCurrent()
    if (!metadata.isDirectory())
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'People account path is not a regular directory.',
        {
          key: 'errors.people.storageInvalid',
        }
      )
  }

  private async read(scope: PeopleAccountPath, assertCurrent: () => void): Promise<PeopleState> {
    try {
      await this.assertDirectory(scope, assertCurrent)
      assertCurrent()
      const metadata = await lstat(scope.file)
      assertCurrent()
      if (!metadata.isFile() || metadata.size > PeopleStorageLimits.bytes)
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'People catalog is not a bounded regular file.',
          {
            key: 'errors.people.storageInvalid',
          }
        )
      const raw = await readFile(scope.file, 'utf8')
      assertCurrent()
      if (Buffer.byteLength(raw) > PeopleStorageLimits.bytes)
        throw userFacingError('STORAGE_READ_FAILED', 'People catalog exceeds its read limit.', {
          key: 'errors.people.storageInvalid',
        })
      const state = PeopleStateSchema.safeParse(JSON.parse(raw) as unknown)
      if (!state.success || state.data.accountHash !== scope.accountHash)
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'People catalog schema or account identity is invalid.',
          { key: 'errors.people.storageInvalid' }
        )
      return state.data
    } catch (error) {
      assertCurrent()
      if (MissingFileSchema.safeParse(error).success)
        return { version: 3, accountHash: scope.accountHash, people: [] }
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
