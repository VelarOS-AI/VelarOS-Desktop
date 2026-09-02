import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { fileURLToPath } from 'node:url'

import { isNull, Log, stringifyPretty, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import * as tar from 'tar'

import type { AppResourcePluginId } from '@velaros/ipc'
import { type AppResourcePluginInstallState } from '@velaros/ipc'

import { storagePathService } from '../storage/core/PathService'

/**
 * 产物清单（由 scripts/build/packagePluginArtifacts.mjs 生成，托管在 artifact base 下）。
 *
 * ```json
 * {
 *   "plugins": {
 *     "markitdown": {
 *       "version": "0.1.6",
 *       "platforms": {
 *         "darwin-arm64": { "file": "markitdown-darwin-arm64-0.1.6.tar.gz", "sha256": "…", "size": 123 }
 *       }
 *     }
 *   }
 * }
 * ```
 */
interface PluginArtifactManifestEntry {
  version: string
  platforms: Record<string, { file: string; sha256: string; size: number }>
}

/** 各插件在安装根下的一级目录名（与 build/electron/resources 及各 resolver 的扫描约定一致）。 */
const PluginToolDirs = {
  codegraph: 'codegraph',
  markitdown: 'markitdown',
  computeruse: 'computer-use',
  whisper: 'whisper',
  lancedb: 'lancedb',
  'claude-agent': 'claude-agent',
  'codex-agent': 'codex-agent',
  chatgpt: 'chatgpt',
} satisfies Record<AppResourcePluginId, string>

interface AppResourcePluginInstallerDependencies {
  installRoot?: () => string
  artifactBase: () => string
  fetchImpl: typeof fetch
  now?: () => number
  onPluginInstalled?: (id: AppResourcePluginId) => Promise<void> | void
}

type InstallListener = () => void
type RuntimeSynchronizer = () => Promise<void> | void

/**
 * 资源插件下载安装器。
 *
 * install(id)：拉取 manifest → 流式下载产物（进度）→ sha256 校验 → tar.gz 解压到
 * staging → 原子 rename 到 <installRoot>/<tool>。全程状态经 subscribe 推送，
 * 完成后各 resolver 因扫描根命中而即时点亮能力，无需重启。
 */
class AppResourcePluginInstaller {
  private readonly log = Log.tag('AppResourcePluginInstaller')
  private readonly installRoot: () => string
  private readonly artifactBase: () => string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly onPluginInstalled: (id: AppResourcePluginId) => Promise<void> | void
  private readonly states = new Map<AppResourcePluginId, AppResourcePluginInstallState>()
  private readonly inflight = new Map<AppResourcePluginId, Promise<void>>()
  private readonly listeners = new Set<InstallListener>()
  private readonly runtimeSynchronizers = new Map<AppResourcePluginId, Set<RuntimeSynchronizer>>()

  constructor(dependencies: AppResourcePluginInstallerDependencies) {
    this.installRoot =
      dependencies.installRoot ?? (() => storagePathService.getVelarOSSharedResourcesDir())
    this.artifactBase = dependencies.artifactBase
    this.fetchImpl = dependencies.fetchImpl
    this.now = dependencies.now ?? Date.now
    this.onPluginInstalled = dependencies.onPluginInstalled ?? (() => undefined)
  }

  /** 订阅安装状态变化（每次 phase/percent 变化触发一次）。 */
  public subscribe(listener: InstallListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 插件能力 owner 注册自己的启停收敛；安装、启用和停用均走这一条生命周期。 */
  public registerRuntimeSynchronizer(
    id: AppResourcePluginId,
    synchronizer: RuntimeSynchronizer
  ): () => void {
    const registrations = this.runtimeSynchronizers.get(id) ?? new Set<RuntimeSynchronizer>()
    registrations.add(synchronizer)
    this.runtimeSynchronizers.set(id, registrations)
    return () => registrations.delete(synchronizer)
  }

  public installState(id: AppResourcePluginId): Nullable<AppResourcePluginInstallState> {
    return toNullable(this.states.get(id))
  }

  /** 安装插件；已有安装进行中时复用同一 Promise。失败状态会被新的 install 重置重试。 */
  public install(id: AppResourcePluginId): Promise<void> {
    const running = this.inflight.get(id)
    if (running) return running

    const task = this.runInstall(id)
      .catch((error) => {
        const reason = error instanceof AppError ? error.message : 'install-failed'
        this.log.warn('插件安装失败', { id, error })
        this.setState(id, { phase: 'failed', error: reason })
      })
      .finally(() => {
        this.inflight.delete(id)
      })
    this.inflight.set(id, task)
    return task
  }

  /** 启停或账号身份变化后，重新同步依赖该插件的内存运行时。 */
  public async synchronizeRuntime(id: AppResourcePluginId): Promise<void> {
    try {
      await this.synchronizeRegisteredRuntime(id)
      this.notify()
    } catch (error) {
      const reason = error instanceof AppError ? error.message : 'plugin-activation-failed'
      this.log.warn('插件运行时同步失败', { id, error })
      this.setState(id, { phase: 'failed', error: reason })
    }
  }

  /** 账号身份导致市场目录或运行时变化时，通知所有现有观察者重新读取。 */
  public announceChange(): void {
    this.notify()
  }

  private async runInstall(id: AppResourcePluginId): Promise<void> {
    this.setState(id, { phase: 'downloading' })

    const artifact = await this.resolveArtifact(id)
    const root = this.installRoot()
    const stagingDir = join(root, `.staging-${id}-${this.now()}`)
    const archivePath = join(stagingDir, artifact.file)

    try {
      await mkdir(stagingDir, { recursive: true })
      await this.downloadArtifact(id, artifact, archivePath)

      this.setState(id, { phase: 'verifying' })
      await this.verifyChecksum(archivePath, artifact.sha256)

      this.setState(id, { phase: 'extracting' })
      const extractDir = join(stagingDir, 'extracted')
      await mkdir(extractDir, { recursive: true })
      await tar.x({ file: archivePath, cwd: extractDir })

      await writeFile(
        join(extractDir, '.velaros-resource.json'),
        `${stringifyPretty({
          schemaVersion: 1,
          resourceId: id,
          version: artifact.version,
          platform: process.platform,
          arch: process.arch,
          artifact: artifact.file,
          sha256: artifact.sha256,
          installedAt: this.now(),
        })}\n`,
        'utf8'
      )

      const toolDir = join(root, PluginToolDirs[id])
      await rm(toolDir, { recursive: true, force: true })
      await rename(extractDir, toolDir)

      this.setState(id, { phase: 'activating' })
      await this.synchronizeRegisteredRuntime(id)

      this.clearState(id)
    } finally {
      await rm(stagingDir, { recursive: true, force: true }).catch(
        () => undefined /* arch-guard:silent-catch-ok 尽力清理暂存目录，删除失败非致命 */
      )
    }
  }

  private async synchronizeRegisteredRuntime(id: AppResourcePluginId): Promise<void> {
    await this.onPluginInstalled(id)
    for (const synchronize of this.runtimeSynchronizers.get(id) ?? []) await synchronize()
  }

  /** 拉取 manifest 并定位当前平台产物。 */
  private async resolveArtifact(
    id: AppResourcePluginId
  ): Promise<{ file: string; sha256: string; size: number; version: string; url: URL }> {
    const base = this.normalizedBase()
    const manifest = await this.fetchManifest(new URL('manifest.json', base))
    const entry = manifest[id]
    if (!entry) {
      throw new AppError('VALIDATION', 'manifest-missing-plugin')
    }

    const platformKey = `${process.platform}-${process.arch}`
    const artifact = entry.platforms[platformKey]
    if (!artifact) {
      throw new AppError('VALIDATION', 'artifact-unavailable-for-platform')
    }

    return { ...artifact, version: entry.version, url: new URL(artifact.file, base) }
  }

  private normalizedBase(): string {
    const base = this.artifactBase()
    return base.endsWith('/') ? base : `${base}/`
  }

  private async fetchManifest(
    url: URL
  ): Promise<Record<string, PluginArtifactManifestEntry | undefined>> {
    const raw = await this.readTextResource(url)
    const parsed = asRecord(JSON.parse(raw))
    const plugins = asRecord(parsed?.plugins)
    if (!plugins) {
      throw new AppError('VALIDATION', 'manifest-invalid')
    }

    return plugins as Record<string, PluginArtifactManifestEntry | undefined>
  }

  private async readTextResource(url: URL): Promise<string> {
    if (url.protocol === 'file:') {
      try {
        return await readFile(fileURLToPath(url), 'utf8')
      } catch {
        throw new AppError('VALIDATION', 'manifest-unavailable')
      }
    }

    const response = await this.fetchImpl(url).catch(() => null)
    if (!response?.ok) {
      throw new AppError('VALIDATION', 'manifest-unavailable')
    }
    return response.text()
  }

  /** 流式下载产物到 staging，按已接收字节推送百分比。 */
  private async downloadArtifact(
    id: AppResourcePluginId,
    artifact: { url: URL; size: number },
    targetPath: string
  ): Promise<void> {
    const source = await this.openArtifactStream(artifact.url)
    const totalBytes = source.totalBytes ?? artifact.size
    let receivedBytes = 0
    let lastPercent = -1

    const progress = new TransformStreamCounter((chunkLength) => {
      receivedBytes += chunkLength
      if (totalBytes <= 0) return
      const percent = Math.min(100, Math.floor((receivedBytes / totalBytes) * 100))
      if (percent === lastPercent) return
      lastPercent = percent
      this.setState(id, { phase: 'downloading', percent })
    })

    await pipeline(source.stream, progress.transform(), createWriteStream(targetPath))
  }

  private async openArtifactStream(
    url: URL
  ): Promise<{ stream: NodeJS.ReadableStream; totalBytes: Nullable<number> }> {
    if (url.protocol === 'file:') {
      const filePath = fileURLToPath(url)
      const fileSize = await stat(filePath)
        .then((info) => info.size)
        .catch(() => null)
      if (isNull(fileSize)) {
        throw new AppError('VALIDATION', 'artifact-unavailable')
      }
      return { stream: createReadStream(filePath), totalBytes: fileSize }
    }

    const response = await this.fetchImpl(url).catch(() => null)
    if (!response?.ok || !response.body) {
      throw new AppError('VALIDATION', 'artifact-unavailable')
    }

    const contentLength = Number.parseInt(response.headers.get('content-length') ?? '', 10)
    return {
      stream: Readable.fromWeb(response.body as NodeReadableStream),
      totalBytes: Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null,
    }
  }

  private async verifyChecksum(archivePath: string, expected: string): Promise<void> {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(archivePath)) {
      hash.update(chunk as Buffer)
    }
    const actual = hash.digest('hex')
    if (actual !== expected.trim().toLowerCase()) {
      throw new AppError('VALIDATION', 'checksum-mismatch')
    }
  }

  private setState(id: AppResourcePluginId, state: AppResourcePluginInstallState): void {
    this.states.set(id, state)
    this.notify()
  }

  private clearState(id: AppResourcePluginId): void {
    this.states.delete(id)
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        this.log.warn('插件安装状态监听器异常', { error })
      }
    }
  }
}

/** 计数透传流：只统计经过的字节数，用于下载进度。 */
class TransformStreamCounter {
  constructor(private readonly onChunk: (chunkLength: number) => void) {}

  public transform() {
    const onChunk = this.onChunk
    return async function* (chunks: AsyncIterable<string | Buffer>) {
      for await (const chunk of chunks) {
        onChunk(chunk.length)
        yield chunk
      }
    }
  }
}

export { AppResourcePluginInstaller, type AppResourcePluginInstallerDependencies }
