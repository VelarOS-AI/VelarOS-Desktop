import { isEmpty, Log } from '@velaros-ai/core'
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
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** 启动检查不阻塞首屏；未打包开发环境和不支持的平台保持静默。 */
  public start(): void {
    if (!this.#isPackaged || !expectedUpdateFiles(this.#platform)) return
    void this.checkForUpdates().catch((error) => {
      this.#log.caught('startup update check failed', error)
    })
  }

  public checkForUpdates(): Promise<DesktopUpdateState> {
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
    if (this.#state.phase !== 'downloaded') {
      throw new AppError('CONFLICT', 'Desktop 更新尚未下载完成。')
    }
    this.updater.quitAndInstall(true, true)
  }

  public async dispose(): Promise<void> {
    this.updater.removeListener('update-available', this.#handleUpdateAvailable)
    this.updater.removeListener('update-not-available', this.#handleUpdateNotAvailable)
    this.updater.removeListener('download-progress', this.#handleDownloadProgress)
    this.updater.removeListener('update-downloaded', this.#handleUpdateDownloaded)
    this.updater.removeListener('error', this.#handleUpdaterError)
    await this.#replaceFeed(null)
    this.#listeners.clear()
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
      if (isEmpty(releases.catalog.artifacts)) {
        await this.#replaceFeed(null)
        this.#setState({ phase: 'idle', currentVersion: this.#currentVersion })
        return this.getState()
      }
      this.#validateReleaseCatalog(releases)
      this.#availableUpdatePolicy = releases.catalog.updatePolicy

      const feed = new ReleaseFeedServer(this.releases, releases)
      const feedUrl = await feed.listen()
      await this.#replaceFeed(feed)
      this.updater.setFeedURL({
        provider: 'generic',
        url: feedUrl,
        channel: 'latest',
        useMultipleRangeRequest: false,
      })
      const result = await this.updater.checkForUpdates()
      if (!result?.isUpdateAvailable) {
        this.#availableUpdatePolicy = 'optional'
        await this.#replaceFeed(null)
      }
      return this.getState()
    } catch (error) {
      await this.#replaceFeed(null)
      this.#setError(error)
      throw error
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
    if (previous && previous !== next) await previous.close()
  }

  readonly #handleUpdateAvailable = (info: UpdateInfo): void => {
    this.#setState({
      phase: 'available',
      currentVersion: this.#currentVersion,
      targetVersion: info.version,
      updatePolicy: this.#availableUpdatePolicy,
    })
    if (this.#availableUpdatePolicy === 'required') {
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
    if (this.#state.phase === 'downloaded') return
    this.#setError(error, this.#state.targetVersion)
  }

  #setError(error: unknown, targetVersion?: string): void {
    this.#setState({
      phase: 'error',
      currentVersion: this.#currentVersion,
      targetVersion,
      ...(targetVersion ? { updatePolicy: this.#state.updatePolicy } : {}),
      error: AppError.getMessage(error),
    })
  }

  #setState(state: Omit<DesktopUpdateState, 'revision' | 'channel'>): void {
    const nextState = { ...state, channel: this.#channel }
    const { revision: _revision, ...currentState } = this.#state
    if (JSON.stringify(currentState) === JSON.stringify(nextState)) return
    this.#state = { ...nextState, revision: this.#state.revision + 1 }
    const snapshot = this.getState()
    for (const listener of this.#listeners) listener(snapshot)
  }
}
