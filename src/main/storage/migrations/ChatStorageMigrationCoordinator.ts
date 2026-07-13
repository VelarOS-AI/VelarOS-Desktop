import { createHash, createPublicKey, verify } from 'node:crypto'
import { access, cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { CHAT_STORAGE_FORMAT_VERSION } from '@velaros/core/constants/chatStorage'
import { StoragePaths } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { writeJsonFileAtomically } from '@velaros/core/utils/FilePersistence'
import { optionalWhen } from '@velaros/core/utils/optionalWhen'

import { storagePathService } from '../core/PathService'

import { WasiStorageMigrationRunner } from './WasiStorageMigrationRunner'

const StorageFormatSchemaVersion = 1
const MigrationPlanSchemaVersion = 1
const MigrationRunnerProtocolVersion = 1
const ResolveTimeoutMs = 15_000
const DownloadTimeoutMs = 60_000

interface ChatStorageFormatMarker {
  schemaVersion: typeof StorageFormatSchemaVersion
  formatVersion: number
  state: 'ready' | 'degraded'
  appVersion: string
  updatedAt: string
  sourceVersion?: number
  backupId?: string
  failure?: string
}

export interface StorageMigrationPlanStep {
  id: string
  sourceVersion: number
  targetVersion: number
  converterVersion: string
  runnerProtocolVersion: typeof MigrationRunnerProtocolVersion
  signingKeyId: string
  platform: string
  file: string
  sha256: string
  size: number
  signature: string
}

interface StorageMigrationPlan {
  schemaVersion: typeof MigrationPlanSchemaVersion
  sourceVersion: number
  targetVersion: number
  platform: string
  steps: StorageMigrationPlanStep[]
}

export interface ChatStorageMigrationProgress {
  percent: number
  phase:
    | 'preparing'
    | 'resolving'
    | 'backing-up'
    | 'downloading'
    | 'converting'
    | 'validating'
    | 'switching'
    | 'done'
}

export type ChatStorageMigrationInspection =
  | { kind: 'ready' }
  | { kind: 'migration-required'; sourceVersion: number }

export interface ChatStorageMigrationResult {
  status: 'migrated' | 'degraded'
  sourceVersion: number
  targetVersion: number
  backupId: string
}

interface StorageMigrationRunner {
  run(input: {
    artifactPath: string
    sourceDirectory: string
    destinationDirectory: string
    sourceVersion: number
    targetVersion: number
  }): Promise<void>
}

interface CoordinatorOptions {
  appVersion: string
  cloudBaseUrl: string
  trustedPublicKeys: Readonly<Record<string, string>>
  fetchImpl?: typeof fetch
  runner?: StorageMigrationRunner
  now?: () => Date
  paths?: {
    chatPath: string
    backupsDirectory: string
    workDirectory: string
  }
}

function readMarker(value: unknown): Nullable<ChatStorageFormatMarker> {
  if (!isObject(value)) return null
  const record = value as Record<string, unknown>
  if (
    record.schemaVersion !== StorageFormatSchemaVersion ||
    !isNumber(record.formatVersion) ||
    (record.state !== 'ready' && record.state !== 'degraded') ||
    !isString(record.appVersion) ||
    !isString(record.updatedAt)
  )
    return null
  return {
    schemaVersion: StorageFormatSchemaVersion,
    formatVersion: record.formatVersion,
    state: record.state,
    appVersion: record.appVersion,
    updatedAt: record.updatedAt,
    sourceVersion: optionalWhen(isNumber(record.sourceVersion), record.sourceVersion as number),
    backupId: optionalWhen(isString(record.backupId), record.backupId as string),
    failure: optionalWhen(isString(record.failure), record.failure as string),
  }
}

function parsePlan(value: unknown): StorageMigrationPlan {
  if (!isObject(value)) throw new AppError('NETWORK', '数据迁移计划格式无效。')
  const record = value as Record<string, unknown>
  if (
    record.schemaVersion !== MigrationPlanSchemaVersion ||
    !isNumber(record.sourceVersion) ||
    !isNumber(record.targetVersion) ||
    !isString(record.platform) ||
    !isArray(record.steps)
  )
    throw new AppError('NETWORK', '数据迁移计划格式无效。')
  const steps = record.steps.map((value) => {
    if (!isObject(value)) throw new AppError('NETWORK', '数据迁移步骤格式无效。')
    const step = value as Record<string, unknown>
    if (
      !isString(step.id) ||
      !isNumber(step.sourceVersion) ||
      !isNumber(step.targetVersion) ||
      !isString(step.converterVersion) ||
      step.runnerProtocolVersion !== MigrationRunnerProtocolVersion ||
      !isString(step.signingKeyId) ||
      !isString(step.platform) ||
      !isString(step.file) ||
      !isString(step.sha256) ||
      !isNumber(step.size) ||
      !isString(step.signature)
    )
      throw new AppError('NETWORK', '数据迁移步骤格式无效。')
    return step as unknown as StorageMigrationPlanStep
  })
  let expectedVersion = record.sourceVersion
  for (const step of steps) {
    if (step.sourceVersion !== expectedVersion || step.targetVersion <= step.sourceVersion) {
      throw new AppError('NETWORK', '数据迁移计划版本链不连续。')
    }
    expectedVersion = step.targetVersion
  }
  if (steps.isEmpty || expectedVersion !== record.targetVersion) {
    throw new AppError('NETWORK', '数据迁移计划没有到达当前格式。')
  }
  return {
    schemaVersion: MigrationPlanSchemaVersion,
    sourceVersion: record.sourceVersion,
    targetVersion: record.targetVersion,
    platform: record.platform,
    steps,
  }
}

export function parseStorageMigrationTrustedKeys(raw: string): Readonly<Record<string, string>> {
  if (!raw.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isObject(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([id, value]) => /^[A-Za-z0-9._-]{1,64}$/.test(id) && isNonBlankString(value)
      ) as Array<[string, string]>
    )
  } catch (error) {
    Log.tag('chat-storage-migration').warn('迁移公钥配置无法解析', { error })
    return {}
  }
}

export function storageMigrationSignaturePayload(step: StorageMigrationPlanStep): string {
  return JSON.stringify([
    'velaros-storage-migration',
    MigrationPlanSchemaVersion,
    step.id,
    step.sourceVersion,
    step.targetVersion,
    step.converterVersion,
    step.runnerProtocolVersion,
    step.signingKeyId,
    step.platform,
    step.file,
    step.sha256,
    step.size,
  ])
}

export class ChatStorageMigrationCoordinator {
  readonly #log = Log.tag('chat-storage-migration')
  readonly #fetch: typeof fetch
  readonly #runner: StorageMigrationRunner
  readonly #now: () => Date

  constructor(private readonly options: CoordinatorOptions) {
    this.#fetch = options.fetchImpl ?? fetch
    this.#runner = options.runner ?? new WasiStorageMigrationRunner()
    this.#now = options.now ?? (() => new Date())
  }

  public async inspect(): Promise<ChatStorageMigrationInspection> {
    const marker = await this.#loadMarker(this.#chatPath())
    if (!marker) {
      if (await this.#markerFileExists(this.#chatPath())) {
        throw new AppError('STORAGE', '聊天存储格式标记已损坏，已拒绝猜测数据版本。')
      }
      await this.#writeMarker(this.#chatPath(), {
        formatVersion: CHAT_STORAGE_FORMAT_VERSION,
        state: 'ready',
      })
      return { kind: 'ready' }
    }
    if (marker.state === 'degraded') {
      const sourceVersion = marker.sourceVersion
      if (sourceVersion && marker.backupId) return { kind: 'migration-required', sourceVersion }
      return { kind: 'ready' }
    }
    if (marker.formatVersion === CHAT_STORAGE_FORMAT_VERSION) return { kind: 'ready' }
    if (marker.formatVersion > CHAT_STORAGE_FORMAT_VERSION) {
      throw new AppError('UNAVAILABLE', '聊天数据来自更高版本的 VelarOS，当前客户端不能降级读取。')
    }
    return { kind: 'migration-required', sourceVersion: marker.formatVersion }
  }

  public async migrate(
    onProgress: (progress: ChatStorageMigrationProgress) => void = () => undefined
  ): Promise<ChatStorageMigrationResult> {
    const liveRoot = this.#chatPath()
    const liveMarker = await this.#loadMarker(liveRoot)
    if (!liveMarker) throw new AppError('STORAGE', '聊天存储格式标记缺失。')
    const sourceVersion =
      liveMarker.state === 'degraded' ? liveMarker.sourceVersion : liveMarker.formatVersion
    if (!sourceVersion || sourceVersion >= CHAT_STORAGE_FORMAT_VERSION) {
      throw new AppError('VALIDATION', '当前聊天存储不需要迁移。')
    }

    onProgress({ percent: 3, phase: 'preparing' })
    await Promise.all([
      mkdir(this.#backupsDirectory(), { recursive: true }),
      mkdir(this.#workDirectory(), { recursive: true }),
    ])
    const backupId =
      liveMarker.state === 'degraded' && liveMarker.backupId
        ? liveMarker.backupId
        : this.#createBackupId(sourceVersion)
    const backupRoot = join(this.#backupsDirectory(), backupId)
    const sourceRoot = liveMarker.state === 'degraded' ? backupRoot : liveRoot

    try {
      if (liveMarker.state !== 'degraded') {
        onProgress({ percent: 10, phase: 'backing-up' })
        await rm(backupRoot, { recursive: true, force: true })
        await cp(liveRoot, backupRoot, { recursive: true, errorOnExist: true })
      }

      onProgress({ percent: 18, phase: 'resolving' })
      const plan = await this.#resolvePlan(sourceVersion)
      const workRoot = join(this.#workDirectory(), backupId)
      await rm(workRoot, { recursive: true, force: true })
      await mkdir(workRoot, { recursive: true })
      let stepSource = sourceRoot

      for (const [index, step] of plan.steps.entries()) {
        const stepBase = 20 + Math.floor((index / plan.steps.length) * 65)
        onProgress({ percent: stepBase, phase: 'downloading' })
        const artifactPath = join(workRoot, step.file)
        await this.#downloadAndVerify(step, artifactPath)
        const stepDestination = join(workRoot, `format-v${step.targetVersion}`)
        await mkdir(stepDestination, { recursive: true })
        onProgress({ percent: Math.min(84, stepBase + 8), phase: 'converting' })
        await this.#runner.run({
          artifactPath,
          sourceDirectory: stepSource,
          destinationDirectory: stepDestination,
          sourceVersion: step.sourceVersion,
          targetVersion: step.targetVersion,
        })
        const outputMarker = await this.#loadMarker(stepDestination)
        if (!outputMarker || outputMarker.formatVersion !== step.targetVersion) {
          throw new AppError(
            'STORAGE',
            `数据转换器没有产出合法的 v${step.targetVersion} 格式标记。`
          )
        }
        stepSource = stepDestination
      }

      onProgress({ percent: 90, phase: 'validating' })
      await this.#validateCurrentStorage(stepSource)
      await this.#writeMarker(stepSource, {
        formatVersion: CHAT_STORAGE_FORMAT_VERSION,
        state: 'ready',
      })
      onProgress({ percent: 97, phase: 'switching' })
      await this.#replaceLiveRoot(stepSource, backupId)
      await rm(workRoot, { recursive: true, force: true })
      onProgress({ percent: 100, phase: 'done' })
      return {
        status: 'migrated',
        sourceVersion,
        targetVersion: CHAT_STORAGE_FORMAT_VERSION,
        backupId,
      }
    } catch (error) {
      this.#log.caught(
        'chat storage migration failed; entering degraded current-format shell',
        error
      )
      await this.#installDegradedShell({
        sourceRoot,
        sourceVersion,
        backupId,
        failure: AppError.from(error).message,
      })
      onProgress({ percent: 100, phase: 'done' })
      return {
        status: 'degraded',
        sourceVersion,
        targetVersion: CHAT_STORAGE_FORMAT_VERSION,
        backupId,
      }
    }
  }

  async #resolvePlan(sourceVersion: number): Promise<StorageMigrationPlan> {
    const baseUrl = this.options.cloudBaseUrl.trim().replace(/\/$/u, '')
    if (!baseUrl) throw new AppError('UNAVAILABLE', 'VelarOS Cloud 地址尚未配置。')
    const platform = `${process.platform}-${process.arch}`
    const url = new URL(`${baseUrl}/v1/storage-migrations/resolve`)
    url.searchParams.set('sourceVersion', String(sourceVersion))
    url.searchParams.set('targetVersion', String(CHAT_STORAGE_FORMAT_VERSION))
    url.searchParams.set('platform', platform)
    const response = await this.#fetch(url, { signal: AbortSignal.timeout(ResolveTimeoutMs) })
    if (!response.ok) throw new AppError('NETWORK', `数据迁移计划请求失败：${response.status}`)
    const plan = parsePlan(await response.json())
    if (
      plan.sourceVersion !== sourceVersion ||
      plan.targetVersion !== CHAT_STORAGE_FORMAT_VERSION ||
      plan.platform !== platform
    )
      throw new AppError('SECURITY', '服务器返回了不匹配当前设备的数据迁移计划。')
    return plan
  }

  async #downloadAndVerify(step: StorageMigrationPlanStep, artifactPath: string): Promise<void> {
    const baseUrl = this.options.cloudBaseUrl.trim().replace(/\/$/u, '')
    const publicKey = this.options.trustedPublicKeys[step.signingKeyId]
    if (!publicKey) throw new AppError('SECURITY', `不信任迁移签名密钥：${step.signingKeyId}`)
    let signatureValid = false
    try {
      signatureValid = verify(
        null,
        Buffer.from(storageMigrationSignaturePayload(step)),
        createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }),
        Buffer.from(step.signature, 'base64')
      )
    } catch (error) {
      throw new AppError('SECURITY', '数据迁移转换器签名无法验证。', error)
    }
    if (!signatureValid) throw new AppError('SECURITY', '数据迁移转换器签名无效。')

    const response = await this.#fetch(
      `${baseUrl}/v1/storage-migrations/artifacts/${encodeURIComponent(step.file)}`,
      { signal: AbortSignal.timeout(DownloadTimeoutMs) }
    )
    if (!response.ok) throw new AppError('NETWORK', `数据迁移转换器下载失败：${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength !== step.size) throw new AppError('SECURITY', '数据迁移转换器大小不匹配。')
    const hash = createHash('sha256').update(bytes).digest('hex')
    if (hash !== step.sha256) throw new AppError('SECURITY', '数据迁移转换器哈希不匹配。')
    await writeFile(artifactPath, bytes, { mode: 0o600 })
  }

  async #validateCurrentStorage(root: string): Promise<void> {
    const marker = await this.#loadMarker(root)
    if (!marker || marker.formatVersion !== CHAT_STORAGE_FORMAT_VERSION) {
      throw new AppError('STORAGE', '迁移结果不是当前聊天格式。')
    }
    const foldersPath = join(root, StoragePaths.CHAT_FOLDERS_FILE)
    const foldersRaw = await readFile(foldersPath, 'utf8').catch(() => null)
    if (foldersRaw) {
      const folders: unknown = JSON.parse(foldersRaw)
      const folderRecord = isObject(folders) ? (folders as Record<string, unknown>) : null
      if (!folderRecord || folderRecord.version !== 1 || !isArray(folderRecord.folders)) {
        throw new AppError('STORAGE', '迁移后的会话目录注册表无效。')
      }
    }
    const sessionsRoot = join(root, StoragePaths.CHAT_SESSIONS_DIR)
    const sessionEntries = await readdir(sessionsRoot, { withFileTypes: true }).catch(() => [])
    for (const entry of sessionEntries) {
      if (!entry.isDirectory()) continue
      const manifestPath = join(
        sessionsRoot,
        entry.name,
        StoragePaths.CHAT_SESSION_ARCHIVE_DIR,
        `manifest-v${CHAT_STORAGE_FORMAT_VERSION}.json`
      )
      const raw = await readFile(manifestPath, 'utf8').catch(() => null)
      if (!raw) continue
      const manifest: unknown = JSON.parse(raw)
      const manifestRecord = isObject(manifest) ? (manifest as Record<string, unknown>) : null
      if (
        !manifestRecord ||
        manifestRecord.version !== CHAT_STORAGE_FORMAT_VERSION ||
        !isString(manifestRecord.sessionId) ||
        !isArray(manifestRecord.timelines) ||
        !isObject(manifestRecord.session)
      )
        throw new AppError('STORAGE', `迁移后的会话 ${entry.name} manifest 无效。`)
      for (const timeline of manifestRecord.timelines) {
        const timelineRecord = isObject(timeline) ? (timeline as Record<string, unknown>) : null
        if (
          !timelineRecord ||
          !isString(timelineRecord.key) ||
          !isNumber(timelineRecord.messageCount) ||
          !isArray(timelineRecord.chunks)
        )
          throw new AppError('STORAGE', `迁移后的会话 ${entry.name} timeline 无效。`)
        let expectedStart = 0
        for (const chunk of timelineRecord.chunks) {
          const chunkRef = isObject(chunk) ? (chunk as Record<string, unknown>) : null
          if (
            !chunkRef ||
            !isString(chunkRef.id) ||
            !isNumber(chunkRef.start) ||
            !isNumber(chunkRef.end) ||
            !isNumber(chunkRef.count) ||
            chunkRef.start !== expectedStart ||
            chunkRef.end - chunkRef.start !== chunkRef.count
          )
            throw new AppError('STORAGE', `迁移后的会话 ${entry.name} chunk 索引无效。`)
          const timelineDirectory = createHash('sha256')
            .update(JSON.stringify(timelineRecord.key))
            .digest('hex')
          const chunkPath = join(
            sessionsRoot,
            entry.name,
            StoragePaths.CHAT_SESSION_ARCHIVE_DIR,
            'messages',
            timelineDirectory,
            `${chunkRef.id}.json`
          )
          const chunkData: unknown = JSON.parse(await readFile(chunkPath, 'utf8'))
          const chunkRecord = isObject(chunkData) ? (chunkData as Record<string, unknown>) : null
          if (
            !chunkRecord ||
            chunkRecord.version !== 1 ||
            chunkRecord.sessionId !== manifestRecord.sessionId ||
            chunkRecord.timelineKey !== timelineRecord.key ||
            chunkRecord.start !== chunkRef.start ||
            chunkRecord.end !== chunkRef.end ||
            !isArray(chunkRecord.messages) ||
            chunkRecord.messages.length !== chunkRef.count
          )
            throw new AppError('STORAGE', `迁移后的会话 ${entry.name} chunk 内容无效。`)
          expectedStart = chunkRef.end
        }
        if (expectedStart !== timelineRecord.messageCount)
          throw new AppError('STORAGE', `迁移后的会话 ${entry.name} 消息数量不完整。`)
      }
    }
  }

  async #installDegradedShell(input: {
    sourceRoot: string
    sourceVersion: number
    backupId: string
    failure: string
  }): Promise<void> {
    const backupRoot = join(this.#backupsDirectory(), input.backupId)
    const backupExists = await this.#loadMarker(backupRoot)
    if (!backupExists && input.sourceRoot !== backupRoot) {
      await rm(backupRoot, { recursive: true, force: true })
      await cp(input.sourceRoot, backupRoot, { recursive: true, errorOnExist: true })
    }
    const shellRoot = join(this.#workDirectory(), `${input.backupId}-degraded`)
    await rm(shellRoot, { recursive: true, force: true })
    await mkdir(join(shellRoot, StoragePaths.CHAT_SESSIONS_DIR), { recursive: true })
    const sourceSessionsRoot = join(backupRoot, StoragePaths.CHAT_SESSIONS_DIR)
    const sessionEntries = await readdir(sourceSessionsRoot, { withFileTypes: true }).catch(
      () => []
    )
    const now = this.#now().getTime()
    const folders = sessionEntries
      .filter((entry) => entry.isDirectory())
      .map((entry, index) => ({
        id: `migration-unavailable-${createHash('sha256').update(entry.name).digest('hex').slice(0, 16)}`,
        kind: 'chat' as const,
        title: '历史会话暂不可用',
        titleManuallyEdited: false,
        isPinned: false,
        sidebarOrder: index,
        archivedAt: null,
        availability: 'migration-failed' as const,
        unavailableState: {
          reason: 'migration-failed' as const,
          sourceVersion: input.sourceVersion,
          backupId: input.backupId,
        },
        surfaceScope: null,
        createdAt: now - index,
        updatedAt: now,
        memberSessionIds: [],
        activeMemberSessionId: '',
      }))
    if (folders.isEmpty) {
      folders.push({
        id: `migration-unavailable-${input.backupId}`,
        kind: 'chat',
        title: '历史会话暂不可用',
        titleManuallyEdited: false,
        isPinned: false,
        sidebarOrder: 0,
        archivedAt: null,
        availability: 'migration-failed',
        unavailableState: {
          reason: 'migration-failed',
          sourceVersion: input.sourceVersion,
          backupId: input.backupId,
        },
        surfaceScope: null,
        createdAt: now,
        updatedAt: now,
        memberSessionIds: [],
        activeMemberSessionId: '',
      })
    }
    await writeJsonFileAtomically(join(shellRoot, StoragePaths.CHAT_FOLDERS_FILE), {
      version: 1,
      activeFolderId: '',
      folders,
      updatedAt: now,
    })
    await this.#writeMarker(shellRoot, {
      formatVersion: CHAT_STORAGE_FORMAT_VERSION,
      state: 'degraded',
      sourceVersion: input.sourceVersion,
      backupId: input.backupId,
      failure: input.failure.slice(0, 500),
    })
    await this.#replaceLiveRoot(shellRoot, `${input.backupId}-failed-shell`)
  }

  async #replaceLiveRoot(nextRoot: string, suffix: string): Promise<void> {
    const liveRoot = this.#chatPath()
    const retiredRoot = join(this.#workDirectory(), `${suffix}-retired`)
    await rm(retiredRoot, { recursive: true, force: true })
    let retired = false
    try {
      await rename(liveRoot, retiredRoot)
      retired = true
      await rename(nextRoot, liveRoot)
      await rm(retiredRoot, { recursive: true, force: true })
    } catch (error) {
      await rm(liveRoot, { recursive: true, force: true }).catch(() => undefined)
      if (retired) await rename(retiredRoot, liveRoot).catch(() => undefined)
      throw new AppError('STORAGE', '聊天存储原子切换失败，已恢复原目录。', error)
    }
  }

  async #loadMarker(root: string): Promise<Nullable<ChatStorageFormatMarker>> {
    try {
      return readMarker(
        JSON.parse(await readFile(join(root, StoragePaths.CHAT_FORMAT_FILE), 'utf8'))
      )
    } catch (error) {
      if (!isObject(error) || (error as { code?: unknown }).code !== 'ENOENT') {
        this.#log.warn('聊天存储格式标记无法读取', { root, error })
      }
      return null
    }
  }

  async #markerFileExists(root: string): Promise<boolean> {
    try {
      await access(join(root, StoragePaths.CHAT_FORMAT_FILE))
      return true
    } catch (error) {
      if (isObject(error) && (error as { code?: unknown }).code === 'ENOENT') return false
      throw new AppError('STORAGE', '无法检查聊天存储格式标记。', error)
    }
  }

  async #writeMarker(
    root: string,
    input: Pick<ChatStorageFormatMarker, 'formatVersion' | 'state'> &
      Partial<Pick<ChatStorageFormatMarker, 'sourceVersion' | 'backupId' | 'failure'>>
  ): Promise<void> {
    await mkdir(root, { recursive: true })
    await writeJsonFileAtomically(join(root, StoragePaths.CHAT_FORMAT_FILE), {
      schemaVersion: StorageFormatSchemaVersion,
      formatVersion: input.formatVersion,
      state: input.state,
      appVersion: this.options.appVersion,
      updatedAt: this.#now().toISOString(),
      sourceVersion: optionalWhen(!!input.sourceVersion, input.sourceVersion),
      backupId: optionalWhen(!!input.backupId, input.backupId),
      failure: optionalWhen(!!input.failure, input.failure),
    } satisfies ChatStorageFormatMarker)
  }

  #createBackupId(sourceVersion: number): string {
    return `v${sourceVersion}-${this.#now().toISOString().replace(/[:.]/gu, '-')}`
  }

  #chatPath(): string {
    return this.options.paths?.chatPath ?? storagePathService.getChatPath()
  }

  #backupsDirectory(): string {
    return this.options.paths?.backupsDirectory ?? storagePathService.getChatMigrationBackupsDir()
  }

  #workDirectory(): string {
    return this.options.paths?.workDirectory ?? storagePathService.getChatMigrationWorkDir()
  }
}
