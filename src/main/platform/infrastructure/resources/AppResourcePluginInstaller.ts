import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { fileURLToPath } from 'node:url'

import { isObject, Log, stringifyPretty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import * as tar from 'tar'

import type { AppResourcePluginId } from '@velaros/ipc'
import { type AppResourcePluginInstallState } from '@velaros/ipc'

import type { PluginArtifact } from '../../domain/types/ResourcesTypes'
import { countArtifactBytes, PluginToolDirs, resolvePluginArtifact } from '../../domain/rules/ResourcesRules'

/** 安装资源的磁盘、网络和目标平台由启动层注入。 */
export interface AppResourcePluginInstallerOptions {
  installRoot: () => string
  artifactBase: () => string
  fetchImpl: typeof fetch
  platform: string
  arch: string
  now?: () => number
}

type InstallListener = () => void
type RuntimeSynchronizer = () => Promise<void> | void

/** 管理资源安装和能力重新同步；退出时取消下载并等待磁盘操作收尾。 */
export interface AppResourcePluginInstallerApi {
  subscribe(listener: InstallListener): () => void
  registerRuntimeSynchronizer(
    id: AppResourcePluginId,
    synchronizer: RuntimeSynchronizer
  ): () => void
  installState(id: AppResourcePluginId): Nullable<AppResourcePluginInstallState>
  install(id: AppResourcePluginId): Promise<void>
  synchronizeRuntime(id: AppResourcePluginId): Promise<void>
  announceChange(): void
  dispose(): Promise<void>
}

export class AppResourcePluginInstaller implements AppResourcePluginInstallerApi {
  private readonly log = Log.tag('AppResourcePluginInstaller')
  private readonly installRoot: () => string
  private readonly artifactBase: () => string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly shutdown = new AbortController()
  private disposal: Nullable<Promise<void>> = null
  private readonly states = new Map<AppResourcePluginId, AppResourcePluginInstallState>()
  private readonly inflight = new Map<AppResourcePluginId, Promise<void>>()
  private readonly synchronizations = new Set<Promise<void>>()
  private readonly listeners = new Set<InstallListener>()
  private readonly runtimeSynchronizers = new Map<AppResourcePluginId, Set<RuntimeSynchronizer>>()

  constructor(private readonly dependencies: AppResourcePluginInstallerOptions) {
    this.installRoot = dependencies.installRoot
    this.artifactBase = dependencies.artifactBase
    this.fetchImpl = dependencies.fetchImpl
    this.now = dependencies.now ?? Date.now
  }

  /** 订阅安装状态变化（每次 phase/percent 变化触发一次）。 */
  public subscribe(listener: InstallListener): () => void {
    if (this.shutdown.signal.aborted) return () => undefined
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 插件能力 owner 注册自己的启停收敛；安装、启用和停用均走这一条生命周期。 */
  public registerRuntimeSynchronizer(
    id: AppResourcePluginId,
    synchronizer: RuntimeSynchronizer
  ): () => void {
    if (this.shutdown.signal.aborted) return () => undefined
    const registrations = this.runtimeSynchronizers.get(id) ?? new Set<RuntimeSynchronizer>()
    registrations.add(synchronizer)
    this.runtimeSynchronizers.set(id, registrations)
    return () => {
      registrations.delete(synchronizer)
      if (!registrations.size) this.runtimeSynchronizers.delete(id)
    }
  }

  public installState(id: AppResourcePluginId): Nullable<AppResourcePluginInstallState> {
    const state = this.states.get(id)
    return state ? { ...state } : null
  }

  /** 安装插件；已有安装进行中时复用同一 Promise。失败状态会被新的 install 重置重试。 */
  public install(id: AppResourcePluginId): Promise<void> {
    if (this.shutdown.signal.aborted) return Promise.resolve()
    const running = this.inflight.get(id)
    if (running) return running

    const task = Promise.resolve()
      .then(() => this.runInstall(id))
      .catch((error) => {
        if (this.shutdown.signal.aborted) return
        const reason = error instanceof AppError ? error.message : 'install-failed'
        this.log.warn('插件安装失败', { id, error })
        this.setState(id, { phase: 'failed', error: reason })
      })
      .finally(() => {
        this.inflight.delete(id)
      })
    this.inflight.set(id, task)
    this.setState(id, { phase: 'downloading' })
    return task
  }

  /** 启停或账号身份变化后，重新同步依赖该插件的内存运行时。 */
  public synchronizeRuntime(id: AppResourcePluginId): Promise<void> {
    if (this.shutdown.signal.aborted) return Promise.resolve()
    const task = Promise.resolve()
      .then(() => this.synchronizeRegisteredRuntime(id))
      .then(() => {
        if (!this.shutdown.signal.aborted) this.notify()
      })
      .catch((error) => {
        if (this.shutdown.signal.aborted) return
        const reason = error instanceof AppError ? error.message : 'plugin-activation-failed'
        this.log.warn('插件运行时同步失败', { id, error })
        this.setState(id, { phase: 'failed', error: reason })
      })
      .finally(() => this.synchronizations.delete(task))
    this.synchronizations.add(task)
    return task
  }

  /** 账号身份导致市场目录或运行时变化时，通知所有现有观察者重新读取。 */
  public announceChange(): void {
    this.notify()
  }

  public dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.disposal = Promise.resolve().then(async () => {
      await Promise.allSettled([...this.inflight.values(), ...this.synchronizations])
      this.listeners.clear()
      this.runtimeSynchronizers.clear()
    })
    this.shutdown.abort()
    return this.disposal
  }

  private async runInstall(id: AppResourcePluginId): Promise<void> {
    this.shutdown.signal.throwIfAborted()

    const artifact = await this.resolveArtifact(id)
    const root = this.installRoot()
    await mkdir(root, { recursive: true })
    const stagingDir = await mkdtemp(join(root, `.staging-${id}-`))
    const archivePath = join(stagingDir, artifact.file)

    try {
      await this.downloadArtifact(id, artifact, archivePath)

      this.setState(id, { phase: 'verifying' })
      await this.verifyChecksum(archivePath, artifact.sha256)

      this.setState(id, { phase: 'extracting' })
      const extractDir = join(stagingDir, 'extracted')
      await mkdir(extractDir, { recursive: true })
      await tar.x({ file: archivePath, cwd: extractDir, strict: true })

      await writeFile(
        join(extractDir, '.velaros-resource.json'),
        `${stringifyPretty({
          schemaVersion: 1,
          resourceId: id,
          version: artifact.version,
          platform: this.dependencies.platform,
          arch: this.dependencies.arch,
          artifact: artifact.file,
          sha256: artifact.sha256,
          installedAt: this.now(),
        })}\n`,
        'utf8'
      )

      const toolDir = join(root, PluginToolDirs[id])
      this.shutdown.signal.throwIfAborted()
      await this.replaceInstalled(extractDir, toolDir, root, id)
      this.shutdown.signal.throwIfAborted()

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
    for (const synchronize of this.runtimeSynchronizers.get(id) ?? []) {
      this.shutdown.signal.throwIfAborted()
      await synchronize()
    }
  }

  /** 替换失败时恢复原目录；恢复失败则保留备份供宿主诊断。 */
  private async replaceInstalled(
    extracted: string,
    target: string,
    root: string,
    id: AppResourcePluginId
  ): Promise<void> {
    const backupRoot = await mkdtemp(join(root, `.previous-${id}-`))
    const backup = join(backupRoot, 'installed')
    let hadPrevious = false
    try {
      await rename(target, backup)
      hadPrevious = true
    } catch (error) {
      if (!(isObject(error) && 'code' in error && error.code === 'ENOENT')) {
        await rm(backupRoot, { recursive: true, force: true })
        throw error
      }
    }
    try {
      await rename(extracted, target)
    } catch (error) {
      if (hadPrevious) {
        try {
          await rename(backup, target)
        } catch (restoreError) {
          throw new AggregateError([error, restoreError], `resource-restore-failed: ${backup}`)
        }
      }
      await rm(backupRoot, { recursive: true, force: true })
      throw error
    }
    await rm(backupRoot, { recursive: true, force: true })
  }

  /** 拉取并验证当前目标平台的安装清单。 */
  private async resolveArtifact(id: AppResourcePluginId): Promise<PluginArtifact> {
    const base = new URL(this.normalizedBase())
    const raw = await this.readTextResource(new URL('manifest.json', base))
    return resolvePluginArtifact(
      JSON.parse(raw),
      id,
      `${this.dependencies.platform}-${this.dependencies.arch}`,
      base
    )
  }

  private normalizedBase(): string {
    const base = this.artifactBase()
    return base.endsWith('/') ? base : `${base}/`
  }

  private async readTextResource(url: URL): Promise<string> {
    if (url.protocol === 'file:') {
      try {
        return await readFile(fileURLToPath(url), {
          encoding: 'utf8',
          signal: this.shutdown.signal,
        })
      } catch {
        throw new AppError('VALIDATION', 'manifest-unavailable')
      }
    }

    const response = await this.fetchImpl(url, { signal: this.shutdown.signal }).catch(() => null)
    if (!response?.ok || this.shutdown.signal.aborted) {
      await response?.body?.cancel()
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
    await pipeline(
      source,
      (chunks) =>
        countArtifactBytes(chunks, artifact.size, (percent) =>
          this.setState(id, { phase: 'downloading', percent })
        ),
      createWriteStream(targetPath),
      { signal: this.shutdown.signal }
    )
  }

  private async openArtifactStream(url: URL): Promise<Readable> {
    if (url.protocol === 'file:') return createReadStream(fileURLToPath(url))
    const response = await this.fetchImpl(url, { signal: this.shutdown.signal })
    if (!response.ok || !response.body || this.shutdown.signal.aborted) {
      await response.body?.cancel()
      throw new AppError('VALIDATION', 'artifact-unavailable')
    }
    return Readable.fromWeb(response.body as NodeReadableStream)
  }

  private async verifyChecksum(archivePath: string, expected: string): Promise<void> {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(archivePath)) {
      this.shutdown.signal.throwIfAborted()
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
    if (this.shutdown.signal.aborted) return
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        this.log.warn('插件安装状态监听器异常', { error })
      }
    }
  }
}
