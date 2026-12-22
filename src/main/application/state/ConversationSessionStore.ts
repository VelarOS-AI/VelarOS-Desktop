import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rm, rmdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

import type { ChatDebugContext } from '@velaros/ipc'
import { z } from 'zod'

import type { RuntimeSessionBinding } from '@velaros-ai/velaros'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import { userFacingError } from '../../../shared/UserFacingError'
import { PersonIdSchema } from '../../domain/rules/PeopleRules'
import type { ConversationHandoff } from '../../domain/types/ConversationHandoffTypes'
import { SnapshotWriteBatch } from '../../infrastructure/storage/SnapshotWriteBatch'
import { sha256Hex } from '../../utils/storage'

interface ConversationSessionContext {
  readonly id: string
  readonly personId: Nullable<string>
  readonly createdAt: number
  readonly configurationKey: string
  readonly binding: RuntimeSessionBinding
  readonly handoff: Nullable<ConversationHandoff>
}

interface ConversationState {
  readonly version: 2
  readonly accountHash: string
  readonly sessionId: string
  readonly executionRoot: string
  readonly currentContextId: string
  readonly contexts: readonly ConversationSessionContext[]
}

export interface ConversationContextRead {
  readonly context: Nullable<ConversationSessionContext>
  readonly executionRoot: Nullable<string>
  readonly contexts: readonly ChatDebugContext[]
}

const GeneratedMediaExtensions = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['video/mp4', 'mp4'],
  ['audio/mpeg', 'mp3'],
])
const MetadataFile = 'conversation.json'
const MetadataMaximumBytes = 16 * 1024 * 1024
const ContextIdSchema = z.string().uuid()
const ContextSchema = z.strictObject({
  id: ContextIdSchema,
  personId: PersonIdSchema.nullable(),
  createdAt: z.number().int().nonnegative().safe(),
  configurationKey: z.string().regex(/^[a-f0-9]{64}$/u),
  binding: z.strictObject({
    executionIdentity: z.string().min(1).max(32768),
    authorizationScope: z.string().min(1).max(32768),
  }),
  handoff: z
    .union([
      z.strictObject({ path: z.string().min(1).refine(isAbsolute), summary: z.string().max(6000) }),
      z.strictObject({ prefixEnd: z.number().int().positive(), summary: z.string().max(6000) }),
    ])
    .nullable(),
})
const ConversationStateSchema = z
  .strictObject({
    version: z.literal(2),
    accountHash: z.string().regex(/^[a-f0-9]{64}$/u),
    sessionId: z.string().min(1).max(512),
    executionRoot: z.string().min(1).max(32768).refine(isAbsolute),
    currentContextId: ContextIdSchema,
    contexts: z.array(ContextSchema).min(1),
  })
  .refine(
    (state) =>
      new Set(state.contexts.map((context) => context.id)).size === state.contexts.length &&
      state.contexts.some((context) => context.id === state.currentContextId)
  )
const MissingFileSchema = z.object({ code: z.literal('ENOENT') })

/** 会话保存资源与可见组织关系；contextId 分别持有固定人员及私有 Platform 存储。 */
export class ConversationSessionStore {
  private readonly queue = createKeyedSerialQueue()

  public constructor(private readonly root: string) {}

  public async resolveWorkspace(workspace?: string): Promise<string | undefined> {
    return workspace ? realpath(workspace) : undefined
  }

  public async storageRoot(): Promise<string> {
    await mkdir(this.root, { recursive: true })
    return realpath(this.root)
  }

  public path(sessionId: string): string {
    return join(this.root, sha256Hex(sessionId).slice(0, 32))
  }

  public contextPath(sessionId: string, contextId: string): string {
    return join(this.path(sessionId), 'contexts', ContextIdSchema.parse(contextId))
  }

  public resourcesPath(sessionId: string): string {
    return join(this.path(sessionId), 'resources')
  }

  public executionBinding(
    sessionId: string,
    account: string,
    personId: Nullable<string>
  ): RuntimeSessionBinding {
    return {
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
    }
  }

  public async read(
    sessionId: string,
    account: string,
    assertCurrent: () => void
  ): Promise<Nullable<ConversationState>> {
    const state = await this.queue.run(sessionId, () =>
      this.readState(sessionId, sha256Hex(account), assertCurrent)
    )
    assertCurrent()
    return state
  }

  /** 只选择已归档的执行上下文，不创建目录或改变当前执行身份。 */
  public async readContext(
    sessionId: string,
    account: string,
    contextId: string | undefined,
    assertCurrent: () => void
  ): Promise<ConversationContextRead> {
    if (contextId !== undefined) ContextIdSchema.parse(contextId)
    const state = await this.read(sessionId, account, assertCurrent)
    const context =
      state?.contexts.find((entry) => entry.id === (contextId ?? state.currentContextId)) ?? null
    if (contextId !== undefined && !context)
      throw new AppError('NOT_FOUND', 'The execution context does not belong to this conversation.')
    return {
      context,
      executionRoot: state?.executionRoot ?? null,
      contexts: (state?.contexts ?? []).map(({ id, personId, createdAt }) => ({
        id,
        personId,
        createdAt,
        isCurrent: id === state!.currentContextId,
      })),
    }
  }

  public async selectContext(
    sessionId: string,
    account: string,
    input: {
      personId: Nullable<string>
      executionRoot: string
      configurationKey: string
      binding: RuntimeSessionBinding
      handoff: Nullable<ConversationHandoff>
    },
    assertCurrent: () => void
  ): Promise<{ context: ConversationSessionContext; previousContextId: Nullable<string> }> {
    return this.queue.run(sessionId, async () => {
      const state = await this.readState(sessionId, sha256Hex(account), assertCurrent)
      assertCurrent()
      if (state && state.executionRoot !== input.executionRoot)
        throw userFacingError(
          'CONFLICT',
          'The conversation execution directory cannot be changed.',
          { key: 'errors.conversation.executionRootChanged' }
        )
      const current =
        state?.contexts.find((context) => context.id === state.currentContextId) ?? null
      const reused =
        current !== null &&
        current.personId === input.personId &&
        current.configurationKey === input.configurationKey
      const id = reused ? current.id : randomUUID()
      const context: ConversationSessionContext = reused
        ? current
        : {
            id,
            personId: input.personId,
            createdAt: Date.now(),
            configurationKey: input.configurationKey,
            handoff: input.handoff,
            binding: {
              ...input.binding,
              executionIdentity: sha256Hex(
                JSON.stringify({ base: input.binding.executionIdentity, contextId: id })
              ),
            },
          }
      if (!reused) {
        const next = ConversationStateSchema.parse({
          version: 2,
          accountHash: sha256Hex(account),
          sessionId,
          executionRoot: input.executionRoot,
          currentContextId: context.id,
          contexts: [...(state?.contexts ?? []), context],
        })
        await this.write(sessionId, next, state === null, assertCurrent)
      }
      await mkdir(this.contextPath(sessionId, context.id), { recursive: true })
      await mkdir(this.resourcesPath(sessionId), { recursive: true })
      assertCurrent()
      return { context, previousContextId: reused ? null : (state?.currentContextId ?? null) }
    })
  }

  public async contextExists(sessionId: string, contextId: string): Promise<boolean> {
    try {
      return (await lstat(this.contextPath(sessionId, contextId))).isDirectory()
    } catch (error) {
      if (MissingFileSchema.safeParse(error).success) return false
      throw error
    }
  }

  public async savePublishedImage(sessionId: string, id: string, path: string): Promise<string> {
    const file = resolvePublishedImagePath(path)
    const mediaType = publishedImageMediaType(file)
    if (!mediaType) throw new AppError('VALIDATION', `Unsupported image type: ${path}`)
    return this.saveMedia(sessionId, id, { mediaType, bytes: await readFile(file) })
  }

  public async saveMedia(
    sessionId: string,
    id: string,
    media: { mediaType: string; bytes: Uint8Array }
  ): Promise<string> {
    const extension = GeneratedMediaExtensions.get(media.mediaType)
    if (!extension) throw new AppError('PROTOCOL', 'Unsupported generated media type.')
    await writeFileAtomically(
      join(this.path(sessionId), 'media', `${id}.${extension}`),
      media.bytes,
      {
        mode: 0o600,
      }
    )
    return `velaros-media://generated/${sha256Hex(sessionId).slice(0, 32)}/${id}.${extension}`
  }

  public async delete(sessionId: string): Promise<void> {
    await this.queue.run(sessionId, () =>
      rm(this.path(sessionId), { recursive: true, force: true })
    )
  }

  private async write(
    sessionId: string,
    state: ConversationState,
    created: boolean,
    assertCurrent: () => void
  ): Promise<void> {
    if (Buffer.byteLength(JSON.stringify(state)) > MetadataMaximumBytes)
      throw new AppError('LIMIT', 'Conversation metadata exceeds its storage limit.')
    const directory = this.path(sessionId)
    const batch = new SnapshotWriteBatch()
    let committed = false
    try {
      await mkdir(directory, { recursive: true })
      assertCurrent()
      await batch.stageJson(join(directory, MetadataFile), state)
      assertCurrent()
      batch.commit()
      committed = true
    } finally {
      batch.dispose()
      if (created && !committed) {
        try {
          await rmdir(directory)
        } catch (error) {
          if (!MissingFileSchema.safeParse(error).success)
            Log.tag('ConversationSessionStore').caught('未提交的会话目录未能清理，保留原件', error)
        }
      }
    }
  }

  private async readState(
    sessionId: string,
    accountHash: string,
    assertCurrent: () => void
  ): Promise<Nullable<ConversationState>> {
    assertCurrent()
    const directory = this.path(sessionId)
    try {
      const metadata = await lstat(directory)
      assertCurrent()
      if (!metadata.isDirectory())
        throw new AppError('STORAGE_READ_FAILED', 'Conversation metadata path is not a directory.')
    } catch (error) {
      assertCurrent()
      if (MissingFileSchema.safeParse(error).success) return null
      throw error
    }
    let state: ConversationState
    try {
      const path = join(directory, MetadataFile)
      const metadata = await lstat(path)
      if (!metadata.isFile() || metadata.size > MetadataMaximumBytes)
        throw new AppError(
          'STORAGE_READ_FAILED',
          'Conversation metadata is not a bounded regular file.'
        )
      const content = await readFile(path, 'utf8')
      assertCurrent()
      if (Buffer.byteLength(content) > MetadataMaximumBytes)
        throw new AppError('STORAGE_READ_FAILED', 'Conversation metadata exceeds its read limit.')
      state = ConversationStateSchema.parse(JSON.parse(content) as unknown)
      if (state.sessionId !== sessionId)
        throw new AppError(
          'STORAGE_READ_FAILED',
          'Conversation metadata has another session identity.'
        )
    } catch (error) {
      assertCurrent()
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'Conversation metadata is invalid; its original data has been preserved.',
        { key: 'errors.people.sessionBindingInvalid' },
        { cause: error }
      )
    }
    if (state.accountHash !== accountHash)
      throw userFacingError('PERMISSION', 'Conversation belongs to another account.', {
        key: 'errors.people.sessionBindingConflict',
      })
    return state
  }
}

const PublishedImageTypes = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
])

function publishedImageMediaType(path: string): Nullable<string> {
  const dot = path.lastIndexOf('.')
  return dot < 0 ? null : (PublishedImageTypes.get(path.slice(dot).toLowerCase()) ?? null)
}

/** 只接受本机绝对路径或 ~ 开头的路径，避免相对路径按执行目录落到别处。 */
function resolvePublishedImagePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new AppError('VALIDATION', 'Image path is empty.')
  if (trimmed === '~' || trimmed.startsWith('~/')) return join(homedir(), trimmed.slice(1))
  if (!isAbsolute(trimmed)) throw new AppError('VALIDATION', `Image path must be absolute: ${path}`)
  return trimmed
}
