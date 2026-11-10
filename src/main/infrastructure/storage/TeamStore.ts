/** 账号隔离的团队聚合存储；组织事实、任务及会话描述共用一个原子写入域。 */
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Team } from '@velaros/ipc'
import { z } from 'zod'

import { stringifyPretty } from '@velaros-ai/velaros/core'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import { userFacingError } from '@shared/UserFacingError'

import { TeamStateSchema, TeamStorageLimits } from '../../domain/rules/TeamRules'

import { SnapshotWriteBatch } from './SnapshotWriteBatch'

interface TeamAccountPath {
  accountHash: string
  directory: string
  file: string
}

type TeamState = z.infer<typeof TeamStateSchema>
const MissingFileSchema = z.object({ code: z.literal('ENOENT') })

export class TeamStore {
  private readonly queue = createKeyedSerialQueue()

  public constructor(private readonly directory: string) {}

  public async list(account: string, assertCurrent: () => void): Promise<Team[]> {
    const scope = this.accountPath(account)
    const teams = await this.queue.run(scope.accountHash, async () => {
      const state = await this.read(scope, assertCurrent)
      assertCurrent()
      return state.teams
    })
    assertCurrent()
    return teams
  }

  public async create(account: string, team: Team, assertCurrent: () => void): Promise<Team> {
    const scope = this.accountPath(account)
    const requested = structuredClone(team)
    const created = await this.queue.run(scope.accountHash, async () => {
      const state = await this.read(scope, assertCurrent)
      assertCurrent()
      if (state.teams.some((current) => current.id === requested.id))
        throw userFacingError('CONFLICT', 'Team identity is already registered.', {
          key: 'errors.team.conflict',
        })
      await this.write(scope, { ...state, teams: [...state.teams, requested] }, assertCurrent)
      return requested
    })
    assertCurrent()
    return created
  }

  /** expectedRevision 为 null 仅供实际执行回执使用；外部命令必须提供明确修订。 */
  public async update(
    account: string,
    teamId: string,
    expectedRevision: Nullable<number>,
    change: (team: Team) => void,
    assertCurrent: () => void
  ): Promise<Team> {
    const scope = this.accountPath(account)
    const updated = await this.queue.run(scope.accountHash, async () => {
      const state = await this.read(scope, assertCurrent)
      assertCurrent()
      const current = state.teams.find((team) => team.id === teamId)
      if (!current)
        throw userFacingError('NOT_FOUND', 'Team does not exist in the current account.', {
          key: 'errors.team.notFound',
        })
      if (expectedRevision !== null && current.revision !== expectedRevision)
        throw userFacingError(
          'CONFLICT',
          'Team revision changed before this command was applied.',
          {
            key: 'errors.team.conflict',
          }
        )
      const next = structuredClone(current)
      change(next)
      assertCurrent()
      // 规范会话的身份与资源快照不能被后续组织命令改写。
      if (
        next.id !== current.id ||
        next.createdAt !== current.createdAt ||
        current.sessions.some(
          (session) =>
            JSON.stringify(next.sessions.find((item) => item.id === session.id)) !==
            JSON.stringify(session)
        )
      )
        throw userFacingError('CONFLICT', 'Canonical Team session ownership cannot be changed.', {
          key: 'errors.team.conflict',
        })
      if (JSON.stringify(next) === JSON.stringify(current)) return current
      next.revision = current.revision + 1
      next.updatedAt = Date.now()
      await this.write(
        scope,
        {
          ...state,
          teams: state.teams.map((team) => (team.id === next.id ? next : team)),
        },
        assertCurrent
      )
      return next
    })
    assertCurrent()
    return updated
  }

  private accountPath(account: string): TeamAccountPath {
    const accountHash = createHash('sha256').update(account).digest('hex')
    const directory = join(this.directory, accountHash)
    return { accountHash, directory, file: join(directory, 'teams.json') }
  }

  private async read(scope: TeamAccountPath, assertCurrent: () => void): Promise<TeamState> {
    assertCurrent()
    try {
      const directory = await lstat(scope.directory)
      assertCurrent()
      const file = await lstat(scope.file)
      assertCurrent()
      if (!directory.isDirectory() || !file.isFile() || file.size > TeamStorageLimits.bytes)
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'Team catalog is not a bounded regular file.',
          {
            key: 'errors.team.storageInvalid',
          }
        )
      const raw = await readFile(scope.file, 'utf8')
      assertCurrent()
      if (Buffer.byteLength(raw) > TeamStorageLimits.bytes)
        throw userFacingError('STORAGE_READ_FAILED', 'Team catalog exceeded its read limit.', {
          key: 'errors.team.storageInvalid',
        })
      const state = TeamStateSchema.safeParse(JSON.parse(raw) as unknown)
      if (!state.success || state.data.accountHash !== scope.accountHash)
        throw userFacingError('STORAGE_READ_FAILED', 'Team catalog schema or account is invalid.', {
          key: 'errors.team.storageInvalid',
        })
      return state.data
    } catch (error) {
      assertCurrent()
      if (MissingFileSchema.safeParse(error).success)
        return { version: 1, accountHash: scope.accountHash, teams: [] }
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'Team catalog could not be read; preserved original.',
        {
          key: 'errors.team.storageInvalid',
        },
        { cause: error }
      )
    }
  }

  private async write(
    scope: TeamAccountPath,
    state: TeamState,
    assertCurrent: () => void
  ): Promise<void> {
    assertCurrent()
    const parsed = TeamStateSchema.safeParse(state)
    if (
      !parsed.success ||
      Buffer.byteLength(stringifyPretty(parsed.data)) > TeamStorageLimits.bytes
    )
      throw userFacingError('LIMIT', 'Team catalog violates its relation or storage limits.', {
        key: 'errors.team.storageInvalid',
      })
    await mkdir(scope.directory, { recursive: true })
    assertCurrent()
    if (!(await lstat(scope.directory)).isDirectory())
      throw userFacingError(
        'STORAGE_WRITE_FAILED',
        'Team account path is not a regular directory.',
        {
          key: 'errors.team.storageInvalid',
        }
      )
    const batch = new SnapshotWriteBatch()
    try {
      await batch.stageJson(scope.file, parsed.data)
      // 租约核验与同步发布之间不让出执行权；失效命令不会写入新账号。
      assertCurrent()
      batch.commit()
    } finally {
      batch.dispose()
    }
  }
}
