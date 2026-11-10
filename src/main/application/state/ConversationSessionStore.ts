import { lstat, mkdir, readFile, realpath, rm, rmdir, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

import { z } from 'zod'

import type { RuntimeSessionBinding } from '@velaros-ai/velaros'
import { Log } from '@velaros-ai/velaros/core'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import { userFacingError } from '../../../shared/UserFacingError'
import { PersonIdSchema } from '../../domain/rules/PeopleRules'
import { SnapshotWriteBatch } from '../../infrastructure/storage/SnapshotWriteBatch'
import { sha256Hex } from '../../utils/storage'

const PersonBindingFile = 'person.json'
const PersonBindingMaximumBytes = 256 * 1024
const PersonBindingSchema = z.strictObject({
  version: z.literal(1),
  accountHash: z.string().regex(/^[a-f0-9]{64}$/u),
  personId: PersonIdSchema.nullable(),
  sessionId: z.string().min(1).max(512),
  executionRoot: z.string().min(1).max(32768).refine(isAbsolute).nullable(),
})
type PersonBinding = z.infer<typeof PersonBindingSchema>
const MissingFileSchema = z.object({ code: z.literal('ENOENT') })

/** Desktop 持有工作区或人员会话的账号、固定执行目录与身份映射；上下文归 Platform。 */
interface ConversationSessionStoreApi {
  resolveWorkspace(workspace?: string): Promise<string | undefined>
  path(sessionId: string): string
  executionBinding(
    sessionId: string,
    account: string,
    personId: Nullable<string>
  ): RuntimeSessionBinding
  exists(sessionId: string): Promise<boolean>
  readOwner(
    sessionId: string,
    account: string,
    assertCurrent: () => void
  ): Promise<Nullable<PersonBinding>>
  bindOwner(
    sessionId: string,
    account: string,
    personId: Nullable<string>,
    assertCurrent: () => void
  ): Promise<void>
  readExecutionRoot(
    sessionId: string,
    account: string,
    personId: Nullable<string>,
    assertCurrent: () => void
  ): Promise<Nullable<string>>
  bindExecutionRoot(
    sessionId: string,
    account: string,
    personId: Nullable<string>,
    executionRoot: string,
    assertCurrent: () => void
  ): Promise<void>
  delete(sessionId: string): Promise<void>
}

export class ConversationSessionStore implements ConversationSessionStoreApi {
  private readonly queue = createKeyedSerialQueue()

  public constructor(private readonly root: string) {}

  public async resolveWorkspace(workspace?: string): Promise<string | undefined> {
    return workspace ? realpath(workspace) : undefined
  }

  public path(sessionId: string): string {
    return join(this.root, sha256Hex(sessionId))
  }

  /** 调用前核验账号与固定会话归属；普通工作区的授权范围独立于其他会话。 */
  public executionBinding(
    sessionId: string,
    account: string,
    personId: Nullable<string>
  ): RuntimeSessionBinding {
    return Object.freeze({
      executionIdentity: sha256Hex(
        JSON.stringify({ product: 'velaros-desktop', account, personId, sessionId })
      ),
      authorizationScope: sha256Hex(
        JSON.stringify({
          product: 'velaros-desktop',
          account,
          personId,
          ...(personId === null ? { sessionId } : {}),
          policy: 'danger-full-access',
          revision: 1,
        })
      ),
    })
  }

  public async exists(sessionId: string): Promise<boolean> {
    try {
      return (await stat(this.path(sessionId))).isDirectory()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }

  public async readOwner(
    sessionId: string,
    account: string,
    assertCurrent: () => void
  ): Promise<Nullable<PersonBinding>> {
    const binding = await this.queue.run(sessionId, () =>
      this.readBinding(sessionId, sha256Hex(account), assertCurrent)
    )
    assertCurrent()
    return binding
  }

  public async bindOwner(
    sessionId: string,
    account: string,
    personId: Nullable<string>,
    assertCurrent: () => void
  ): Promise<void> {
    assertCurrent()
    const binding = PersonBindingSchema.parse({
      version: 1,
      accountHash: sha256Hex(account),
      personId,
      sessionId,
      executionRoot: null,
    })
    await this.queue.run(sessionId, async () => {
      assertCurrent()
      const current = await this.readBinding(sessionId, binding.accountHash, assertCurrent)
      assertCurrent()
      if (current) {
        if (current.personId !== personId)
          throw userFacingError('CONFLICT', 'Conversation already belongs to another Person.', {
            key: 'errors.people.sessionBindingConflict',
          })
        return
      }
      const directory = this.path(sessionId)
      const batch = new SnapshotWriteBatch()
      let committed = false
      try {
        await mkdir(directory, { recursive: true })
        assertCurrent()
        await batch.stageJson(join(directory, PersonBindingFile), binding)
        // 最终租约核验与同步发布之间不让出执行权。
        assertCurrent()
        batch.commit()
        committed = true
      } finally {
        batch.dispose()
        if (!committed) {
          try {
            // 仅移除本次未提交且仍为空的目录，不回收任何已有会话数据。
            await rmdir(directory)
          } catch (error) {
            if (!MissingFileSchema.safeParse(error).success)
              Log.tag('ConversationSessionStore').caught('未提交身份目录未能清理，保留原件', error)
          }
        }
      }
    })
    assertCurrent()
  }

  public async readExecutionRoot(
    sessionId: string,
    account: string,
    personId: Nullable<string>,
    assertCurrent: () => void
  ): Promise<Nullable<string>> {
    const binding = await this.queue.run(sessionId, () =>
      this.readBinding(sessionId, sha256Hex(account), assertCurrent)
    )
    assertCurrent()
    if (binding && binding.personId !== personId)
      throw userFacingError('CONFLICT', 'Conversation already belongs to another Person.', {
        key: 'errors.people.sessionBindingConflict',
      })
    return binding?.executionRoot ?? null
  }

  /** 调用方提交真实路径；首次打开执行资源前固定，失败后也不撤销可能已经生效的执行身份。 */
  public async bindExecutionRoot(
    sessionId: string,
    account: string,
    personId: Nullable<string>,
    executionRoot: string,
    assertCurrent: () => void
  ): Promise<void> {
    assertCurrent()
    await this.queue.run(sessionId, async () => {
      const binding = await this.readBinding(sessionId, sha256Hex(account), assertCurrent)
      assertCurrent()
      if (!binding || binding.personId !== personId)
        throw userFacingError(
          'CONFLICT',
          'Execution requires the canonical conversation Person binding.',
          {
            key: 'errors.people.sessionBindingConflict',
          }
        )
      if (binding.executionRoot) {
        if (binding.executionRoot !== executionRoot)
          throw userFacingError(
            'CONFLICT',
            'The conversation execution directory cannot be changed.',
            {
              key: 'errors.conversation.executionRootChanged',
            }
          )
        return
      }
      const next = PersonBindingSchema.parse({ ...binding, executionRoot })
      const batch = new SnapshotWriteBatch()
      try {
        await batch.stageJson(join(this.path(sessionId), PersonBindingFile), next)
        // 账号、取消检查与原子发布处于同一同步段，撤销后不发布执行目录。
        assertCurrent()
        batch.commit()
      } finally {
        batch.dispose()
      }
    })
    assertCurrent()
  }

  public async delete(sessionId: string): Promise<void> {
    await this.queue.run(sessionId, () =>
      rm(this.path(sessionId), { recursive: true, force: true })
    )
  }

  private async readBinding(
    sessionId: string,
    accountHash: string,
    assertCurrent: () => void
  ): Promise<Nullable<PersonBinding>> {
    assertCurrent()
    const directory = this.path(sessionId)
    try {
      const metadata = await lstat(directory)
      assertCurrent()
      if (!metadata.isDirectory())
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'Conversation identity path is not a directory.',
          {
            key: 'errors.people.sessionBindingInvalid',
          }
        )
    } catch (error) {
      assertCurrent()
      if (MissingFileSchema.safeParse(error).success) return null
      throw error
    }
    // 目录存在却没有身份文件属于不完整或其他代际数据，不能默认为当前账号绑定。
    let binding: PersonBinding
    try {
      const file = join(directory, PersonBindingFile)
      const metadata = await lstat(file)
      assertCurrent()
      if (!metadata.isFile() || metadata.size > PersonBindingMaximumBytes)
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'Conversation Person binding is not a bounded regular file.',
          {
            key: 'errors.people.sessionBindingInvalid',
          }
        )
      const raw = await readFile(file, 'utf8')
      assertCurrent()
      if (Buffer.byteLength(raw) > PersonBindingMaximumBytes)
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'Conversation Person binding exceeds its read limit.',
          {
            key: 'errors.people.sessionBindingInvalid',
          }
        )
      binding = PersonBindingSchema.parse(JSON.parse(raw) as unknown)
      if (binding.sessionId !== sessionId)
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'Conversation Person binding has a different session identity.',
          {
            key: 'errors.people.sessionBindingInvalid',
          }
        )
    } catch (error) {
      assertCurrent()
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'Conversation Person binding is invalid; its original data has been preserved.',
        { key: 'errors.people.sessionBindingInvalid' },
        { cause: error }
      )
    }
    if (binding.accountHash !== accountHash)
      throw userFacingError('PERMISSION', 'Conversation belongs to another account.', {
        key: 'errors.people.sessionBindingConflict',
      })
    return binding
  }
}
