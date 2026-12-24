import type { DesktopUpdateChannel } from '@velaros/ipc'
import type { DesktopUpdateState } from '@velaros/ipc'
import { type DesktopUpdatePolicy } from '@velaros/ipc'
import type { AppUpdater, ProgressInfo, UpdateDownloadedEvent, UpdateInfo } from 'electron-updater'
import { CancellationToken } from 'electron-updater'

import { gt, prerelease, valid } from 'semver'

import { isEmpty, Log, optionalWhen } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { userFacingError } from '@shared/UserFacingError'

import { selectCoreMetadata } from '../../domain/rules/CoreUpdateMetadata'
import type { CoreUpdateReuseEntry } from '../../domain/rules/CoreUpdateReuse'
import {
  expectedUpdateFiles,
  releaseForProfile,
  validateReleaseCatalog,
} from '../../domain/rules/UpdatesRules'
import type {
  CurrentSoftwareReleaseArtifact,
  DesktopUpdateListener,
  DesktopUpdateProfile,
  DesktopUpdateTarget,
  ResolvedSoftwareReleaseCatalog,
  SoftwareReleaseDownload,
} from '../../domain/types/UpdatesTypes'
import type { UpdateDownloadCache } from '../../infrastructure/storage/UpdateDownloadCache'

import { ReleaseFeedServer } from './ReleaseFeedServer'
import { ReleaseUpdateEvents } from './ReleaseUpdateEvents'

export interface SoftwareReleaseSource {
  openSoftwareReleaseEvents?(
    channel: string,
    signal: AbortSignal,
    profile?: DesktopUpdateProfile
  ): Promise<Response>
  getCurrentSoftwareReleases(input: {
    readonly channel: string
    readonly platform: NodeJS.Platform
    readonly arch: string
    readonly profile?: DesktopUpdateProfile
  }): Promise<ResolvedSoftwareReleaseCatalog>

  fetchSoftwareReleaseArtifact(
    input: SoftwareReleaseDownload,
    init?: RequestInit
  ): Promise<Response>
}

interface DesktopUpdateServiceOptions extends DesktopUpdateTarget {
  readonly currentVersion: string
  readonly isPackaged: boolean
  readonly releases: SoftwareReleaseSource
  readonly updater: DesktopUpdater
  readonly onMacInstallReady?: (listener: () => void) => () => void
  readonly downloadCache?: UpdateDownloadCache
  readonly profile?: DesktopUpdateProfile
  readonly canReuseSeed?: (id: string) => Promise<boolean>
  readonly isWifi?: () => Promise<boolean>
}

interface DesktopUpdaterEvents {
  'update-available': (info: UpdateInfo) => void
  'update-not-available': (info: UpdateInfo) => void
  'download-progress': (progress: ProgressInfo) => void
  'update-downloaded': (event: UpdateDownloadedEvent) => void
  error: (error: Error) => void
}

/** 更新服务只依赖配置、操作和事件；事件订阅不依赖 SDK 的链式返回值。 */
interface DesktopUpdater
  extends Pick<
    AppUpdater,
    | 'autoDownload'
    | 'allowPrerelease'
    | 'autoInstallOnAppQuit'
    | 'autoRunAppAfterInstall'
    | 'disableDifferentialDownload'
    | 'logger'
    | 'checkForUpdates'
    | 'downloadUpdate'
    | 'quitAndInstall'
  > {
  setFeedURL(options: {
    provider: 'generic'
    url: string
    channel: 'latest'
    useMultipleRangeRequest: false
  }): void
  on<Event extends keyof DesktopUpdaterEvents>(
    event: Event,
    listener: DesktopUpdaterEvents[Event]
  ): void
  removeListener<Event extends keyof DesktopUpdaterEvents>(
    event: Event,
    listener: DesktopUpdaterEvents[Event]
  ): void
}

const DownloadRetryLimit = 3
const DownloadRetryDelayMs = 1000

/** 主进程唯一的更新状态机，借用组合根提供的 Electron 更新器。 */
export interface DesktopUpdateServiceApi {
  getState(): DesktopUpdateState
  subscribe(listener: DesktopUpdateListener): () => void
  start(): void
  wake(): void
  reconnect(): void
  checkForUpdates(): Promise<DesktopUpdateState>
  downloadUpdate(): Promise<DesktopUpdateState>
  pauseUpdate(): Promise<DesktopUpdateState>
  restartToUpdate(): void | Promise<void>
  dispose(): Promise<void>
}

export class DesktopUpdateService implements DesktopUpdateServiceApi {
  readonly #log = Log.tag('DesktopUpdateService')
  readonly #listeners = new Set<DesktopUpdateListener>()
  readonly #channel: DesktopUpdateChannel
  readonly #currentVersion: string
  readonly #isPackaged: boolean
  readonly #platform: NodeJS.Platform
  readonly #arch: string
  #core?: { seedId: string; fileName: string; reuse?: readonly CoreUpdateReuseEntry[] }
  #fullOnly = false
  #selectedArtifact?: CurrentSoftwareReleaseArtifact
  #replacementMode?: 'download' | 'paused'
  #installingCached = false
  #controller?: AbortController
  #cancellation?: CancellationToken
  #releases?: ResolvedSoftwareReleaseCatalog
  readonly #cached = new Map<string, string>()
  #state: DesktopUpdateState
  #feed: Nullable<ReleaseFeedServer> = null
  #checkPromise: Nullable<Promise<DesktopUpdateState>> = null
  #downloadPromise: Nullable<Promise<DesktopUpdateState>> = null
  #availableUpdatePolicy: DesktopUpdatePolicy = 'optional'
  readonly #events?: ReleaseUpdateEvents
  readonly #unsubscribeMacInstallReady?: () => void
  #probingWifi = false
  #disposed = false
  #disposePromise: Nullable<Promise<void>> = null
  #feedStartup: Nullable<Promise<Nullable<string>>> = null
  #feedClosing: Promise<void> = Promise.resolve()

  public constructor(private readonly options: DesktopUpdateServiceOptions) {
    this.#channel = options.channel
    this.#currentVersion = options.currentVersion
    this.#isPackaged = options.isPackaged
    this.#platform = options.platform
    this.#arch = options.arch
    const { releases } = options
    if (releases.openSoftwareReleaseEvents) {
      this.#events = new ReleaseUpdateEvents(
        (signal) => releases.openSoftwareReleaseEvents!(this.#channel, signal, options.profile),
        () => this.#reconcileRelease(),
        (error) => this.#log.caught('update subscription failed; will reconnect', error)
      )
    }
    this.#state = {
      revision: 0,
      phase: 'idle',
      channel: this.#channel,
      currentVersion: this.#currentVersion,
    }

    this.options.updater.autoDownload = false
    this.options.updater.allowPrerelease = this.#channel !== 'stable'
    this.options.updater.autoInstallOnAppQuit = true
    this.options.updater.autoRunAppAfterInstall = true
    this.options.updater.disableDifferentialDownload = true
    this.options.updater.logger = {
      info: (message) => this.#log.info(String(message)),
      warn: (message) => this.#log.warn(String(message)),
      error: (message) => this.#log.error(String(message)),
      debug: (message) => this.#log.debug(String(message)),
    }
    this.options.updater.on('update-available', this.#handleUpdateAvailable)
    this.options.updater.on('update-not-available', this.#handleUpdateNotAvailable)
    this.options.updater.on('download-progress', this.#handleDownloadProgress)
    this.options.updater.on('update-downloaded', this.#handleUpdateDownloaded)
    this.options.updater.on('error', this.#handleUpdaterError)
    this.#unsubscribeMacInstallReady = options.onMacInstallReady?.(() => {
      if (this.#state.phase === 'preparing' && !this.#controller?.signal.aborted)
        this.#setState({ ...this.#state, phase: 'downloaded' })
    })
  }

  public getState(): DesktopUpdateState {
    return { ...this.#state }
  }

  public subscribe(listener: DesktopUpdateListener): () => void {
    if (this.#disposed) return () => undefined
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** 启动检查不阻塞首屏；未打包开发环境和不支持的平台保持静默。 */
  public start(): void {
    if (this.#disposed || !this.#isPackaged || !expectedUpdateFiles(this.#platform)) return
    this.#events?.start()
  }

  public wake(): void {
    this.#tryAutomaticDownload()
  }

  public reconnect(): void {
    this.#events?.reconnect()
  }

  #canReplaceDownload(): boolean {
    return ['downloading', 'retrying', 'paused'].includes(this.#state.phase)
  }

  async #reconcileRelease(): Promise<void> {
    await this.#checkPromise?.catch((error: unknown) => {
      this.#log.debug('Previous update check failed before release notification', { error })
    })
    if (this.#disposed) return
    if (this.#canReplaceDownload() && this.#state.targetVersion) {
      await this.#startCheck(this.#state.targetVersion)
    } else if (
      !this.#downloadPromise &&
      !['preparing', 'downloaded', 'restarting'].includes(this.#state.phase)
    ) {
      await this.checkForUpdates()
    }
  }

  public checkForUpdates(): Promise<DesktopUpdateState> {
    this.#assertOpen()
    if (
      this.#downloadPromise ||
      this.#state.phase === 'downloading' ||
      this.#state.phase === 'paused' ||
      this.#state.phase === 'preparing' ||
      this.#state.phase === 'downloaded' ||
      this.#state.phase === 'restarting'
    ) {
      throw new AppError('CONFLICT', 'Desktop 更新正在下载或等待安装，不能重复检查。')
    }
    return this.#startCheck()
  }

  #startCheck(replacingVersion?: string): Promise<DesktopUpdateState> {
    if (this.#checkPromise) return this.#checkPromise
    const operation = Promise.resolve()
      .then(() => this.#performUpdateCheck(replacingVersion))
      .finally(() => {
        if (this.#checkPromise === operation) this.#checkPromise = null
      })
    this.#checkPromise = operation
    return operation
  }

  public downloadUpdate(): Promise<DesktopUpdateState> {
    this.#assertOpen()
    if (this.#downloadPromise) return this.#downloadPromise
    if (
      this.#state.phase !== 'available' &&
      this.#state.phase !== 'paused' &&
      !(this.#state.phase === 'error' && this.#state.targetVersion)
    ) {
      throw new AppError('CONFLICT', '当前没有可下载的 Desktop 更新。')
    }

    const targetVersion = this.#state.targetVersion
    this.#installingCached = false
    const controller = new AbortController()
    this.#controller = controller
    const cancellation = new CancellationToken()
    this.#cancellation = cancellation
    // 在状态通知前登记任务，订阅者重入时共享同一次下载。
    const operation = Promise.resolve()
      .then(async () => {
        if (this.#disposed) return this.getState()
        this.#setState({
          phase: 'downloading',
          currentVersion: this.#currentVersion,
          targetVersion,
          updatePolicy: this.#state.updatePolicy,
          percent: this.#state.percent ?? 0,
          transferredBytes: this.#state.transferredBytes ?? 0,
        })
        if (this.#disposed) return this.getState()
        if (this.#core && !(await this.#canInstallCore()))
          await this.#selectFullRelease(controller.signal)
        if (!(await this.#prepareSelectedUpdate(cancellation, controller.signal))) {
          await this.#selectFullRelease(controller.signal)
          await this.#prepareSelectedUpdate(cancellation, controller.signal)
        }
        return this.getState()
      })
      .catch((error) => {
        if (controller.signal.aborted) {
          if (!this.#replacementMode && this.#state.phase !== 'downloaded')
            this.#setState({ ...this.#state, phase: 'paused', bytesPerSecond: 0 })
          return this.getState()
        }
        this.#setError(error, targetVersion)
        throw error
      })
      .finally(() => {
        if (this.#downloadPromise === operation) this.#downloadPromise = null
      })
    this.#downloadPromise = operation
    return operation
  }

  public async pauseUpdate(): Promise<DesktopUpdateState> {
    this.#assertOpen()
    if (!this.#downloadPromise || !['downloading', 'retrying'].includes(this.#state.phase))
      return this.getState()
    this.#controller?.abort()
    this.#cancellation?.cancel()
    await this.#downloadPromise
    return this.getState()
  }

  /** 核心包在缓存后或原生准备途中失去种子时，由同一次下载切换到完整包。 */
  async #prepareSelectedUpdate(
    cancellation: CancellationToken,
    signal: AbortSignal
  ): Promise<boolean> {
    if (this.options.downloadCache && this.#releases) {
      if (!this.#selectedArtifact)
        throw new AppError('SECURITY', 'Update metadata does not select an admitted package.')
      await this.#cacheArtifactWithRetries(this.#selectedArtifact, signal)
      if (this.#core && !(await this.#canInstallCore())) return false
      this.#installingCached = true
      this.#setState({ ...this.#state, phase: 'preparing', bytesPerSecond: 0 })
    }
    signal.throwIfAborted()
    try {
      await this.options.updater.downloadUpdate(cancellation)
      return true
    } catch (error) {
      signal.throwIfAborted()
      if (this.#core && !(await this.#canInstallCore())) return false
      throw error
    }
  }

  async #cacheArtifactWithRetries(
    artifact: CurrentSoftwareReleaseArtifact,
    signal: AbortSignal
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      signal.throwIfAborted()
      this.#setState({ ...this.#state, phase: 'downloading', retryAttempt: undefined })
      try {
        await this.#cacheArtifact(artifact, signal)
        return
      } catch (error) {
        if (
          signal.aborted ||
          !(error instanceof AppError) ||
          error.code !== 'NETWORK' ||
          attempt >= DownloadRetryLimit
        )
          throw error
        this.#log.caught('update download interrupted; resuming cached bytes', error)
        this.#setState({
          ...this.#state,
          phase: 'retrying',
          retryAttempt: attempt + 1,
          bytesPerSecond: 0,
        })
        await TimerScope.sleep(DownloadRetryDelayMs * 2 ** attempt, {
          signal,
          label: 'DesktopUpdate.retry',
        })
      }
    }
  }

  async #cacheArtifact(
    artifact: CurrentSoftwareReleaseArtifact,
    signal: AbortSignal
  ): Promise<void> {
    const releases = this.#releases!
    const started = Date.now()
    let initialBytes: Nullable<number> = null
    const path = await this.options.downloadCache!.download(
      artifact,
      (init) =>
        this.options.releases.fetchSoftwareReleaseArtifact(
          {
            baseUrl: releases.baseUrl,
            artifact,
          },
          init
        ),
      signal,
      (transferred) => {
        initialBytes ??= transferred
        this.#handleDownloadProgress({
          total: artifact.sizeBytes,
          transferred,
          percent: (transferred / artifact.sizeBytes) * 100,
          delta: 0,
          bytesPerSecond: Math.round(
            ((transferred - initialBytes) * 1000) / Math.max(1, Date.now() - started)
          ),
        })
      },
      this.#core?.fileName === artifact.fileName ? this.#core.reuse : undefined
    )
    this.#cached.set(artifact.fileName, path)
  }

  public restartToUpdate(): void | Promise<void> {
    this.#assertOpen()
    if (this.#state.phase === 'restarting') return
    if (this.#state.phase !== 'downloaded') {
      throw new AppError('CONFLICT', 'Desktop 更新尚未下载完成。')
    }
    const downloaded = this.getState()
    // 在交接前广播状态，避免重复请求安装。
    this.#setState({ ...downloaded, phase: 'restarting' })
    if (this.#core) return this.#restartCore(downloaded)
    this.#handoff(downloaded)
  }

  #handoff(downloaded: DesktopUpdateState): void {
    try {
      this.options.updater.quitAndInstall(true, true)
    } catch (error) {
      this.#setState(downloaded)
      throw error
    }
  }

  async #canInstallCore(): Promise<boolean> {
    return !!this.#core && this.#canReuseSeed(this.#core.seedId)
  }

  async #canReuseSeed(id: string): Promise<boolean> {
    try {
      return (await this.options.canReuseSeed?.(id)) ?? false
    } catch (error) {
      this.#log.caught('Runtime seed unavailable for core update', error)
      return false
    }
  }

  async #selectFullRelease(signal?: AbortSignal): Promise<void> {
    this.#fullOnly = true
    this.#core = undefined
    this.#selectedArtifact = undefined
    this.#installingCached = false
    const release = this.#releases!
    const result = await this.#checkFeed(release)
    signal?.throwIfAborted()
    if (this.#disposed || !result?.isUpdateAvailable || !this.#selectedArtifact)
      throw new AppError('UNAVAILABLE', 'Complete desktop update is unavailable')
  }

  async #restartCore(downloaded: DesktopUpdateState): Promise<void> {
    if (await this.#canInstallCore()) {
      if (!this.#disposed) this.#handoff(downloaded)
      return
    }
    try {
      await this.#downloadPromise
      if (this.#disposed) return
      await this.#selectFullRelease()
      await this.downloadUpdate()
    } catch (error) {
      this.#setError(error, downloaded.targetVersion)
      throw error
    }
  }

  public dispose(): Promise<void> {
    if (this.#disposePromise) return this.#disposePromise
    this.#disposed = true
    this.#events?.dispose()
    this.#unsubscribeMacInstallReady?.()
    this.#controller?.abort()
    this.#cancellation?.cancel()
    // 关闭回执只等待本地 feed 收束；远端目录请求迟到时由关闭态拒绝继续初始化。
    this.#disposePromise = Promise.resolve().then(async () => {
      const closing = this.#replaceFeed(null)
      await Promise.allSettled(this.#feedStartup ? [this.#feedStartup] : [])
      await closing
      await Promise.allSettled(this.#downloadPromise ? [this.#downloadPromise] : [])
      await this.#replaceFeed(null)
    })
    this.options.updater.removeListener('update-available', this.#handleUpdateAvailable)
    this.options.updater.removeListener('update-not-available', this.#handleUpdateNotAvailable)
    this.options.updater.removeListener('download-progress', this.#handleDownloadProgress)
    this.options.updater.removeListener('update-downloaded', this.#handleUpdateDownloaded)
    // electron-updater 仍可能为已发出的请求发出 error；在其回执结束前保留静默接收者。
    void Promise.allSettled([this.#checkPromise, this.#downloadPromise]).then(() => {
      this.options.updater.removeListener('error', this.#handleUpdaterError)
    })
    this.#listeners.clear()
    return this.#disposePromise
  }

  #assertOpen(): void {
    if (this.#disposed) {
      throw userFacingError('UNAVAILABLE', 'Desktop update service has been disposed.', {
        key: 'errors.desktopUpdate.closed',
      })
    }
  }

  async #beginReplacement(
    replacingVersion: string,
    artifacts: readonly CurrentSoftwareReleaseArtifact[]
  ): Promise<boolean> {
    const version = artifacts[0]?.version
    // 目录返回期间可能已收齐字节并开始校验，此时要让原安装继续。
    if (
      this.#events?.hasPendingRelease ||
      (!this.#canReplaceDownload() && this.#state.phase !== 'error') ||
      this.#state.targetVersion !== replacingVersion ||
      !version ||
      !valid(version) ||
      !gt(version, replacingVersion) ||
      (this.#channel === 'stable' && prerelease(version)) ||
      !artifacts.some(
        (artifact) =>
          artifact.format.toLowerCase() === (this.#platform === 'linux' ? 'appimage' : 'zip')
      )
    )
      return false
    this.#replacementMode =
      this.#state.phase === 'paused' || this.#controller?.signal.aborted ? 'paused' : 'download'
    const oldArtifact = this.#selectedArtifact
    this.#setState({ phase: 'checking', currentVersion: this.#currentVersion })
    this.#controller?.abort()
    this.#cancellation?.cancel()
    await this.#downloadPromise
    if (this.#disposed) return false
    if (oldArtifact) await this.options.downloadCache?.discardPartial(oldArtifact)
    return !this.#disposed
  }

  async #performUpdateCheck(replacingVersion?: string): Promise<DesktopUpdateState> {
    if (this.#disposed || !this.#isPackaged || !expectedUpdateFiles(this.#platform))
      return this.getState()
    if (!replacingVersion)
      this.#setState({ phase: 'checking', currentVersion: this.#currentVersion })
    if (this.#disposed) return this.getState()

    try {
      const catalog = await this.options.releases.getCurrentSoftwareReleases({
        channel: this.#channel,
        platform: this.#platform,
        arch: this.#arch,
        ...(this.options.profile ? { profile: this.options.profile } : {}),
      })
      const releases = releaseForProfile(catalog, this.options.profile)
      if (!isEmpty(releases.catalog.artifacts))
        validateReleaseCatalog(releases, {
          channel: this.#channel,
          platform: this.#platform,
          arch: this.#arch,
        })
      if (this.#disposed) return this.getState()
      if (
        replacingVersion &&
        !(await this.#beginReplacement(replacingVersion, releases.catalog.artifacts))
      )
        return this.getState()
      if (
        releases.catalog.artifacts.every((artifact) => artifact.version === this.#currentVersion)
      ) {
        await this.#replaceFeed(null)
        await this.options.downloadCache?.cleanInstalledArtifacts(releases.catalog.artifacts)
        this.#setState({ phase: 'idle', currentVersion: this.#currentVersion })
        return this.getState()
      }
      this.#cached.clear()
      this.#selectedArtifact = undefined
      this.#releases = releases
      this.#availableUpdatePolicy = releases.catalog.updatePolicy

      this.#fullOnly = false
      this.#core = undefined
      const result = await this.#checkFeed(releases)
      if (this.#disposed) return this.getState()
      if (!result?.isUpdateAvailable) {
        this.#availableUpdatePolicy = 'optional'
        await this.#replaceFeed(null)
      }
      if (this.#replacementMode === 'download' && this.#state.phase === 'available') {
        void this.downloadUpdate().catch((error: unknown) => {
          this.#log.caught('replacement update download failed', error)
        })
      }
      return this.getState()
    } catch (error) {
      // 查询失败时保留还在工作的旧下载和 feed，订阅层负责重新连接。
      if (replacingVersion && !this.#replacementMode) throw error
      await this.#replaceFeed(null)
      if (this.#disposed) return this.getState()
      this.#setError(error)
      throw error
    } finally {
      if (this.#state.phase !== 'error') this.#replacementMode = undefined
    }
  }

  async #checkFeed(releases: ResolvedSoftwareReleaseCatalog) {
    const url = await this.#startFeed(releases)
    if (!url || this.#disposed) return null
    this.options.updater.setFeedURL({
      provider: 'generic',
      url,
      channel: 'latest',
      useMultipleRangeRequest: false,
    })
    return this.options.updater.checkForUpdates()
  }

  async #startFeed(releases: ResolvedSoftwareReleaseCatalog): Promise<Nullable<string>> {
    const { profile } = this.options
    let metadata: Promise<Buffer> | undefined
    const select =
      profile && this.options.downloadCache
        ? (bytes: Buffer) => {
            // 同一 feed 的 HEAD、GET 和原生准备必须看到同一份清单。切回完整包时创建新的 feed。
            metadata ??= selectCoreMetadata(
              bytes,
              releases.catalog.artifacts,
              profile,
              async (id) => !this.#fullOnly && this.#canReuseSeed(id)
            ).then((choice) => {
              if (this.#feed === feed)
                this.#core =
                  choice.seedId && choice.fileName
                    ? { seedId: choice.seedId, fileName: choice.fileName, reuse: choice.reuse }
                    : undefined
              return choice.bytes
            })
            return metadata
          }
        : undefined
    const feed = new ReleaseFeedServer(
      this.options.releases,
      releases,
      (artifact, range) => {
        const path = this.#cached.get(artifact.fileName)
        return path ? this.options.downloadCache!.stream(path, range) : null
      },
      select
    )
    // 先登记启动回执，再进入 listen；发布前与发布后均核对当前生命周期。
    const startup = Promise.resolve().then(async () => {
      if (this.#disposed) return null
      try {
        const url = await feed.listen()
        if (this.#disposed) {
          await this.#closeFeed(feed)
          return null
        }
        await this.#replaceFeed(feed)
        return this.#disposed ? null : url
      } catch (error) {
        if (this.#feed !== feed) await this.#closeFeed(feed)
        throw error
      }
    })
    this.#feedStartup = startup
    try {
      return await startup
    } finally {
      if (this.#feedStartup === startup) this.#feedStartup = null
    }
  }

  async #replaceFeed(next: Nullable<ReleaseFeedServer>): Promise<void> {
    const previous = this.#feed
    this.#feed = next
    if (previous && previous !== next) await this.#closeFeed(previous)
    else await this.#feedClosing
  }

  #closeFeed(feed: ReleaseFeedServer): Promise<void> {
    const closing = this.#feedClosing.then(() => feed.close())
    this.#feedClosing = closing.catch((error) => {
      this.#log.caught('update feed close failed', error)
    })
    return closing
  }

  readonly #handleUpdateAvailable = (info: UpdateInfo): void => {
    const format = expectedUpdateFiles(this.#platform)?.packageFormat
    const names = new Set(
      info.files.map((file) =>
        decodeURIComponent(new URL(file.url, 'https://update.invalid/').pathname.split('/').at(-1)!)
      )
    )
    this.#selectedArtifact = this.#releases?.catalog.artifacts.find(
      (artifact) =>
        (this.#core
          ? artifact.fileName === this.#core.fileName
          : !artifact.fileName.startsWith('VelarOS-Core-')) &&
        names.has(artifact.fileName) &&
        artifact.format.toLowerCase() === format &&
        artifact.version === info.version
    )
    // 核心包只允许在显式安装交接前再次核验。Mac 的 Squirrel 也须延迟到该时刻。
    this.options.updater.autoInstallOnAppQuit = !this.#core && !this.#fullOnly
    if ((this.#core || this.#replacementMode) && !this.#selectedArtifact)
      throw new AppError('SECURITY', 'Replacement metadata does not select the admitted package.')
    this.#setState({
      phase: this.#replacementMode === 'paused' ? 'paused' : 'available',
      currentVersion: this.#currentVersion,
      targetVersion: info.version,
      updatePolicy: this.#availableUpdatePolicy,
    })
    if (!this.#replacementMode) this.#tryAutomaticDownload()
  }

  #tryAutomaticDownload(): void {
    if (
      this.#disposed ||
      this.#probingWifi ||
      this.#downloadPromise ||
      this.#state.phase !== 'available' ||
      !this.options.isWifi
    )
      return
    this.#probingWifi = true
    const revision = this.#state.revision
    void this.options
      .isWifi()
      .then((wifi) => {
        this.#probingWifi = false
        if (revision !== this.#state.revision) {
          this.#tryAutomaticDownload()
        } else if (wifi && !this.#disposed && !this.#downloadPromise) {
          return this.downloadUpdate()
        }
        return undefined
      })
      .catch((error) => {
        this.#probingWifi = false
        this.#log.caught('automatic update download failed', error)
      })
  }

  readonly #handleUpdateNotAvailable = (): void => {
    this.#availableUpdatePolicy = 'optional'
    this.#setState({ phase: 'idle', currentVersion: this.#currentVersion })
  }

  readonly #handleDownloadProgress = (progress: ProgressInfo): void => {
    if (
      this.#installingCached ||
      this.#controller?.signal.aborted ||
      this.#state.phase === 'restarting'
    )
      return
    this.#setState({
      phase: progress.percent >= 100 ? 'verifying' : 'downloading',
      currentVersion: this.#currentVersion,
      targetVersion: this.#state.targetVersion,
      updatePolicy: this.#state.updatePolicy,
      percent: Math.max(0, Math.min(100, progress.percent)),
      transferredBytes: progress.transferred,
      totalBytes: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    })
  }

  readonly #handleUpdateDownloaded = (event: UpdateDownloadedEvent): void => {
    if (
      this.#controller?.signal.aborted ||
      !['downloading', 'verifying', 'preparing'].includes(this.#state.phase)
    )
      return
    // macOS 此事件只表示 ZIP 已交给本机更新源，原生更新器仍需展开并准备安装。
    this.#setState({
      phase:
        this.options.onMacInstallReady && this.options.updater.autoInstallOnAppQuit
          ? 'preparing'
          : 'downloaded',
      currentVersion: this.#currentVersion,
      targetVersion: event.version,
      updatePolicy: this.#state.updatePolicy,
      percent: 100,
    })
  }

  readonly #handleUpdaterError = (error: Error): void => {
    if (
      this.#disposed ||
      this.#controller?.signal.aborted ||
      this.#state.phase === 'downloaded' ||
      (this.#downloadPromise &&
        this.#state.phase !== 'restarting' &&
        !(this.options.onMacInstallReady && this.#state.phase === 'preparing'))
    )
      return
    this.#setError(error, this.#state.targetVersion)
  }

  #setError(error: unknown, targetVersion?: string): void {
    this.#setState({
      ...this.#state,
      phase: 'error',
      currentVersion: this.#currentVersion,
      targetVersion,
      updatePolicy: optionalWhen(targetVersion, this.#state.updatePolicy),
      error: AppError.getMessage(error),
    })
  }

  #setState(state: Omit<DesktopUpdateState, 'revision' | 'channel'>): void {
    if (this.#disposed) return
    const nextState = { ...state, channel: this.#channel }
    const { revision: _revision, ...currentState } = this.#state
    if (JSON.stringify(currentState) === JSON.stringify(nextState)) return
    this.#state = { ...nextState, revision: this.#state.revision + 1 }
    const snapshot = this.getState()
    for (const listener of this.#listeners) {
      try {
        listener(snapshot)
      } catch (error) {
        this.#log.caught('update state listener failed', error)
      }
    }
  }
}
