import { userFacingError } from '@shared/errors/UserFacingError'
import { isEmpty, Log, optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { AppUpdater, ProgressInfo, UpdateDownloadedEvent, UpdateInfo } from 'electron-updater'

import type { DesktopUpdateChannel } from '@velaros/ipc'
import type { DesktopUpdateState } from '@velaros/ipc'
import { type DesktopUpdatePolicy } from '@velaros/ipc'

import { ReleaseFeedServer } from './ReleaseFeedServer'
import type { ResolvedSoftwareReleaseCatalog, SoftwareReleaseSource } from './ReleaseSource'

interface DesktopUpdateServiceOptions {
  readonly channel: DesktopUpdateChannel
  readonly currentVersion: string
  readonly isPackaged: boolean
  readonly platform?: NodeJS.Platform
  readonly arch?: string
}

type DesktopUpdateListener = (state: DesktopUpdateState) => void

function expectedUpdateFiles(platform: NodeJS.Platform): Nullable<{
  readonly metadata: string
  readonly packageFormat: string
}> {
  switch (platform) {
    case 'darwin':
      return { metadata: 'latest-mac.yml', packageFormat: 'zip' }
    case 'win32':
      return { metadata: 'latest.yml', packageFormat: 'exe' }
    case 'linux':
      return { metadata: 'latest-linux.yml', packageFormat: 'appimage' }
    default:
      return null
  }
}

/** 主进程唯一的 Desktop 自动更新状态机。 */
export class DesktopUpdateService {
  readonly #log = Log.tag('DesktopUpdateService')
  readonly #listeners = new Set<DesktopUpdateListener>()
  readonly #channel: DesktopUpdateChannel
  readonly #currentVersion: string
  readonly #isPackaged: boolean
  readonly #platform: NodeJS.Platform
  readonly #arch: string
  #state: DesktopUpdateState
  #feed: Nullable<ReleaseFeedServer> = null
  #checkPromise: Nullable<Promise<DesktopUpdateState>> = null
  #downloadPromise: Nullable<Promise<DesktopUpdateState>> = null
  #availableUpdatePolicy: DesktopUpdatePolicy = 'optional'
  #disposed = false
  #disposePromise: Nullable<Promise<void>> = null
  #feedStartup: Nullable<Promise<Nullable<string>>> = null
  #feedClosing: Promise<void> = Promise.resolve()

  public constructor(
    private readonly releases: SoftwareReleaseSource,
    private readonly updater: AppUpdater,
    options: DesktopUpdateServiceOptions
  ) {
    this.#channel = options.channel
    this.#currentVersion = options.currentVersion
    this.#isPackaged = options.isPackaged
    this.#platform = options.platform ?? process.platform
    this.#arch = options.arch ?? process.arch
    this.#state = {
      revision: 0,
      phase: 'idle',
      channel: this.#channel,
      currentVersion: this.#currentVersion,
    }

    this.updater.autoDownload = false
    this.updater.allowPrerelease = this.#channel !== 'stable'
    this.updater.autoInstallOnAppQuit = true
    this.updater.autoRunAppAfterInstall = true
    this.updater.disableDifferentialDownload = true
    this.updater.logger = {
      info: (message) => this.#log.info(String(message)),
      warn: (message) => this.#log.warn(String(message)),
      error: (message) => this.#log.error(String(message)),
      debug: (message) => this.#log.debug(String(message)),
    }
    this.updater.on('update-available', this.#handleUpdateAvailable)
    this.updater.on('update-not-available', this.#handleUpdateNotAvailable)
    this.updater.on('download-progress', this.#handleDownloadProgress)
    this.updater.on('update-downloaded', this.#handleUpdateDownloaded)
    this.updater.on('error', this.#handleUpdaterError)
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
    void this.checkForUpdates().catch((error) => {
      this.#log.caught('startup update check failed', error)
    })
  }

  public checkForUpdates(): Promise<DesktopUpdateState> {
    this.#assertOpen()
    if (
      this.#downloadPromise ||
      this.#state.phase === 'downloading' ||
      this.#state.phase === 'downloaded'
    ) {
      throw new AppError('CONFLICT', 'Desktop 更新正在下载或等待安装，不能重复检查。')
    }
    if (this.#checkPromise) return this.#checkPromise
    const operation = this.#performUpdateCheck().finally(() => {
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
      !(this.#state.phase === 'error' && this.#state.targetVersion)
    ) {
      throw new AppError('CONFLICT', '当前没有可下载的 Desktop 更新。')
    }

    const targetVersion = this.#state.targetVersion
    this.#setState({
      phase: 'downloading',
      currentVersion: this.#currentVersion,
      targetVersion,
      updatePolicy: this.#state.updatePolicy,
      percent: 0,
      transferredBytes: 0,
    })
    if (this.#disposed) return Promise.resolve(this.getState())
    const operation = this.updater
      .downloadUpdate()
      .then(() => this.getState())
      .catch((error) => {
        this.#setError(error, targetVersion)
        throw error
      })
      .finally(() => {
        if (this.#downloadPromise === operation) this.#downloadPromise = null
      })
    this.#downloadPromise = operation
    return operation
  }

  public restartToUpdate(): void {
    this.#assertOpen()
    if (this.#state.phase !== 'downloaded') {
      throw new AppError('CONFLICT', 'Desktop 更新尚未下载完成。')
    }
    this.updater.quitAndInstall(true, true)
  }

  public dispose(): Promise<void> {
    if (this.#disposePromise) return this.#disposePromise
    this.#disposed = true
    // 关闭回执只等待本地 feed 收束；远端目录请求迟到时由关闭态拒绝继续初始化。
    this.#disposePromise = Promise.resolve().then(async () => {
      const closing = this.#replaceFeed(null)
      await Promise.allSettled(this.#feedStartup ? [this.#feedStartup] : [])
      await closing
      await this.#replaceFeed(null)
    })
    this.updater.removeListener('update-available', this.#handleUpdateAvailable)
    this.updater.removeListener('update-not-available', this.#handleUpdateNotAvailable)
    this.updater.removeListener('download-progress', this.#handleDownloadProgress)
    this.updater.removeListener('update-downloaded', this.#handleUpdateDownloaded)
    // electron-updater 仍可能为已发出的请求发出 error；在其回执结束前保留静默接收者。
    void Promise.allSettled([this.#checkPromise, this.#downloadPromise]).then(() => {
      this.updater.removeListener('error', this.#handleUpdaterError)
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

  async #performUpdateCheck(): Promise<DesktopUpdateState> {
    if (!this.#isPackaged || !expectedUpdateFiles(this.#platform)) return this.getState()
    this.#setState({ phase: 'checking', currentVersion: this.#currentVersion })

    try {
      const releases = await this.releases.getCurrentSoftwareReleases({
        channel: this.#channel,
        platform: this.#platform,
        arch: this.#arch,
      })
      if (this.#disposed) return this.getState()
      if (isEmpty(releases.catalog.artifacts)) {
        await this.#replaceFeed(null)
        this.#setState({ phase: 'idle', currentVersion: this.#currentVersion })
        return this.getState()
      }
      this.#validateReleaseCatalog(releases)
      this.#availableUpdatePolicy = releases.catalog.updatePolicy

      const feedUrl = await this.#startFeed(releases)
      if (this.#disposed || !feedUrl) return this.getState()
      this.updater.setFeedURL({
        provider: 'generic',
        url: feedUrl,
        channel: 'latest',
        useMultipleRangeRequest: false,
      })
      const result = await this.updater.checkForUpdates()
      if (this.#disposed) return this.getState()
      if (!result?.isUpdateAvailable) {
        this.#availableUpdatePolicy = 'optional'
        await this.#replaceFeed(null)
      }
      return this.getState()
    } catch (error) {
      await this.#replaceFeed(null)
      if (this.#disposed) return this.getState()
      this.#setError(error)
      throw error
    }
  }

  async #startFeed(releases: ResolvedSoftwareReleaseCatalog): Promise<Nullable<string>> {
    const feed = new ReleaseFeedServer(this.releases, releases)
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

  #validateReleaseCatalog(releases: ResolvedSoftwareReleaseCatalog): void {
    const expected = expectedUpdateFiles(this.#platform)
    if (
      !expected ||
      releases.catalog.product !== 'desktop' ||
      releases.catalog.channel !== this.#channel ||
      (releases.catalog.updatePolicy !== 'optional' && releases.catalog.updatePolicy !== 'required')
    ) {
      throw new AppError('SECURITY', 'Desktop 更新目录与请求通道不一致。')
    }
    const fileNames = new Set<string>()
    const versions = new Set<string>()
    for (const artifact of releases.catalog.artifacts) {
      if (
        artifact.channel !== this.#channel ||
        artifact.platform !== this.#platform ||
        artifact.arch !== this.#arch ||
        !artifact.isCurrent ||
        artifact.softwareProduct !== 'desktop' ||
        (this.#channel === 'stable' &&
          (!artifact.attestationVerified || artifact.signatureStatus === 'unsigned')) ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(artifact.fileName) ||
        !/^[a-f0-9]{64}$/u.test(artifact.sha256) ||
        !Number.isSafeInteger(artifact.sizeBytes) ||
        artifact.sizeBytes <= 0 ||
        fileNames.has(artifact.fileName)
      ) {
        throw new AppError('SECURITY', 'Desktop 更新目录未通过完整性校验。')
      }
      fileNames.add(artifact.fileName)
      versions.add(artifact.version)
    }
    if (versions.size !== 1) {
      throw new AppError('SECURITY', 'Desktop 更新目录包含不一致的版本。')
    }
    const metadata = releases.catalog.artifacts.filter(
      (artifact) => artifact.artifactRole === 'update-metadata' && artifact.format === 'yml'
    )
    const hasPackage = releases.catalog.artifacts.some(
      (artifact) => artifact.format.toLowerCase() === expected.packageFormat
    )
    if (metadata.length !== 1 || !hasPackage) {
      throw new AppError('SECURITY', 'Desktop 更新目录缺少当前平台的更新元数据或安装包。')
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
    this.#setState({
      phase: 'available',
      currentVersion: this.#currentVersion,
      targetVersion: info.version,
      updatePolicy: this.#availableUpdatePolicy,
    })
    if (!this.#disposed && this.#availableUpdatePolicy === 'required') {
      void this.downloadUpdate().catch((error) => {
        this.#log.caught('required update download failed', error)
      })
    }
  }

  readonly #handleUpdateNotAvailable = (): void => {
    this.#availableUpdatePolicy = 'optional'
    this.#setState({ phase: 'idle', currentVersion: this.#currentVersion })
  }

  readonly #handleDownloadProgress = (progress: ProgressInfo): void => {
    this.#setState({
      phase: 'downloading',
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
    this.#setState({
      phase: 'downloaded',
      currentVersion: this.#currentVersion,
      targetVersion: event.version,
      updatePolicy: this.#state.updatePolicy,
      percent: 100,
    })
  }

  readonly #handleUpdaterError = (error: Error): void => {
    if (this.#disposed || this.#state.phase === 'downloaded') return
    this.#setError(error, this.#state.targetVersion)
  }

  #setError(error: unknown, targetVersion?: string): void {
    this.#setState({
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
    for (const listener of this.#listeners) listener(snapshot)
  }
}
