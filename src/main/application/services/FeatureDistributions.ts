import type { DesktopFeatureInstallProgress, DesktopPluginManifest } from '@velaros/ipc'
import { featureManifestSdk } from '@velaros/ipc/feature-contract'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import { AuthorDistributionId, PluginDistributionSchema } from '../../domain/rules/PluginRules'
import type { PluginStore } from '../../infrastructure/storage/PluginStore'

import type { FeatureInstallTask } from './FeatureInstallTask'

export interface FeatureDistributionSource {
  getPluginManifest(signal: AbortSignal): Promise<{ baseUrl: string; value: unknown }>
  fetchPluginArtifact(
    input: { baseUrl: string; file: string },
    signal: AbortSignal
  ): Promise<Response>
}

type DistributionIndex = ReturnType<typeof PluginDistributionSchema.parse>
export interface FeatureRelease {
  readonly id: string
  readonly version: string
  readonly baseUrl?: string
  readonly target: { readonly file: string; readonly size: number; readonly sha256: string }
}

type ProgressListener = (state: DesktopFeatureInstallProgress) => void

/** 官方归档共用下载、核验与登记流程。本地完整包直接从核验阶段开始。 */
export class FeatureDistributions {
  private readonly platform = `${process.platform}-${process.arch}`
  private published: DistributionIndex = { plugins: {}, authorFeatures: {} }
  private readonly active = new Map<string, DesktopFeatureInstallProgress>()
  private readonly listeners = new Set<ProgressListener>()
  private bundled?: DistributionIndex['plugins']
  private refreshing?: Promise<void>
  private requested = 0
  private applied = 0

  constructor(
    private readonly store: PluginStore,
    private readonly source: FeatureDistributionSource
  ) {}

  public refresh(signal: AbortSignal): Promise<void> {
    this.refreshing ??= this.readPublished(AbortSignal.any([signal, AbortSignal.timeout(8000)]))
      .then(() => {})
      .finally(() => {
        this.refreshing = undefined
      })
    return this.refreshing
  }

  private async readPublished(signal: AbortSignal) {
    const request = ++this.requested
    const { baseUrl, value } = await this.source.getPluginManifest(signal)
    signal.throwIfAborted()
    const index = PluginDistributionSchema.parse(value)
    if (request > this.applied) {
      this.published = index
      this.applied = request
    }
    return { baseUrl, ...index }
  }

  public availableVersion(
    manifest: Pick<DesktopPluginManifest, 'id' | 'version'>,
    installedVersion?: string
  ): string {
    const release =
      this.published.plugins[manifest.id] ?? this.published.authorFeatures[manifest.id]
    // 目录描述本身不含可安装的归档。只用当前平台的已发布文件和完整介质提示升级。
    const seed = (this.bundled ??= this.store.seeds())[manifest.id]
    let available = installedVersion
    for (const candidate of [seed, release]) {
      if (
        candidate?.platforms[this.platform] &&
        (!available || featureManifestSdk.satisfiesVersion(candidate.version, `>${available}`))
      )
        available = candidate.version
    }
    return available ?? manifest.version
  }

  public authorCatalog() {
    return Object.entries(this.published.authorFeatures)
      .filter(([, release]) => release.platforms[this.platform])
      .map(([id, { platforms: _platforms, ...details }]) => ({ id, ...details }))
  }

  public installProgress(): readonly DesktopFeatureInstallProgress[] {
    return [...this.active.values()]
  }

  public subscribeProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 查询经目录选中的精确归档。审批只读取元数据，确认后再流式下载。 */
  public async resolveRelease(
    id: string,
    installedVersion: LooseOptional<string>,
    seedOnly: boolean,
    signal: AbortSignal,
    onRemote?: () => void,
    updateVersion?: string
  ): Promise<FeatureRelease> {
    const manifest = this.store.catalog().find((item) => item.id === id)
    const author = AuthorDistributionId.safeParse(id).success
    if (!manifest && !author)
      throw new AppError('NOT_FOUND', 'Feature is not in the distribution catalog')
    const local = this.store.seeds()[id]
    const cached = this.published.plugins[id]
    const useLocal =
      !!local?.platforms[this.platform] &&
      (seedOnly ||
        ((!installedVersion ||
          featureManifestSdk.satisfiesVersion(local.version, `>${installedVersion}`)) &&
          !(
            cached?.platforms[this.platform] &&
            featureManifestSdk.satisfiesVersion(cached.version, `>${local.version}`)
          )))

    if (seedOnly && !useLocal)
      throw new AppError('NOT_FOUND', 'Pro installer is missing its offline Feature')
    if (!useLocal) onRemote?.()
    const remote = useLocal ? undefined : await this.readPublished(signal)
    const entry = remote ? (author ? remote.authorFeatures[id] : remote.plugins[id]) : local
    const target = entry?.platforms[this.platform]
    if (
      updateVersion &&
      (!installedVersion ||
        !target ||
        entry?.version !== updateVersion ||
        !featureManifestSdk.satisfiesVersion(updateVersion, `>${installedVersion}`))
    )
      throw userFacingError('CONFLICT', 'Selected plugin update is no longer available', {
        key: 'settings.featureVersionChanged',
      })
    if (!target || !entry)
      throw userFacingError('UNAVAILABLE', 'Feature archive is not published for this platform', {
        key: 'settings.featureReleaseUnavailable',
      })
    if (
      installedVersion &&
      featureManifestSdk.satisfiesVersion(installedVersion, `>${entry.version}`)
    )
      throw new AppError('CONFLICT', 'Installed Feature is newer than the available release')
    return { id, version: entry.version, baseUrl: remote?.baseUrl, target }
  }

  public async install(
    id: string,
    installedVersion: LooseOptional<string>,
    seedOnly: boolean,
    signal: AbortSignal,
    register: (path: string, authorRelease?: { id: string; version: string }) => Promise<unknown>,
    approved?: FeatureRelease,
    task?: FeatureInstallTask
  ): Promise<void> {
    const author = AuthorDistributionId.safeParse(id).success
    const manifest = author ? undefined : this.store.catalog().find((item) => item.id === id)
    const featureId = author ? id : `@velaros-ai/skill-${id}`
    let receivedBytes = 0
    let totalBytes: number | undefined
    let lastBroadcast = -Infinity
    const report = (phase: DesktopFeatureInstallProgress['phase']) => {
      const previous = this.active.get(featureId)
      const state = { featureId, requestId: task?.requestId, phase, receivedBytes, totalBytes }
      if (phase === 'completed' || phase === 'failed') this.active.delete(featureId)
      else this.active.set(featureId, state)
      const now = performance.now()
      if (
        previous?.phase === phase &&
        previous.totalBytes === totalBytes &&
        previous.receivedBytes > 0 &&
        receivedBytes !== totalBytes &&
        now - lastBroadcast < 100
      )
        return
      lastBroadcast = now
      for (const listener of this.listeners) {
        try {
          listener(state)
        } catch (error) {
          Log.tag('FeatureDistributions').warn('安装进度通知失败', error)
        }
      }
    }

    try {
      signal.throwIfAborted()
      // 等待远端清单时即可暂停，离线包仍直接进入校验。
      const release = await this.resolveRelease(
        id,
        installedVersion,
        seedOnly,
        signal,
        () => task?.beginDownload(report),
        task?.updateVersion
      )
      const { target, baseUrl, version } = release
      if (
        approved &&
        (approved.id !== id ||
          approved.version !== version ||
          approved.baseUrl !== baseUrl ||
          approved.target.file !== target.file ||
          approved.target.size !== target.size ||
          approved.target.sha256 !== target.sha256)
      )
        throw new AppError(
          'CONFLICT',
          'Feature release changed after approval. Request approval for the new release.'
        )
      signal.throwIfAborted()
      const transferPhase = baseUrl === undefined ? 'verifying' : 'downloading'
      totalBytes = target.size
      const download = baseUrl === undefined ? undefined : task
      report(download?.paused ? 'paused' : transferPhase)
      await download?.waitForResume()
      const response =
        baseUrl === undefined
          ? this.store.seedResponse(target.file)
          : await this.source.fetchPluginArtifact({ baseUrl, file: target.file }, signal)
      const progress = {
        waitForResume: download ? () => download.waitForResume() : undefined,
        received: (bytes: number) => {
          receivedBytes = bytes
          report(transferPhase)
        },
        verifying: () => {
          download?.endDownload()
          report('verifying')
        },
        installing: () => report('installing'),
      }
      if (manifest) {
        const prepared = await this.store.prepare(
          { ...manifest, version },
          response,
          target,
          signal,
          progress
        )
        try {
          await register(prepared.directory)
        } finally {
          await this.store.discard(prepared.generation)
        }
      } else {
        await this.store.withAuthorArchive(response, target, signal, progress, (path) =>
          register(path, { id, version })
        )
      }
      report('completed')
    } catch (error) {
      report('failed')
      throw error
    }
  }
}
