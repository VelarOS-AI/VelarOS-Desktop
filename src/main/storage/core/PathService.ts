import electron from 'electron'
import { existsSync, mkdirSync } from 'fs'
import { createHash } from 'crypto'
import { join } from 'path'
import { StoragePaths } from '@shared/constants/storage'
import { WorkspaceInternalDirectoryNames } from '@shared/constants/workspaceVisibility'
import { AppError } from '@shared/error'
import { Singleton } from './Singleton'

const { app } = electron
const BrowserExplicitSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i
const BrowserLocalAddressPattern = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i
const BrowserMultiPartPublicSuffixes = new Set([
  'co.uk',
  'com.au',
  'com.cn',
  'com.hk',
  'com.sg',
  'co.jp',
  'net.cn',
  'org.cn',
])

class StoragePathService extends Singleton {
  constructor() {
    super()
  }

  private ensureDir(path: string): string {
    if (!existsSync(path)) {
      mkdirSync(path, { recursive: true })
    }
    return path
  }

  private isDevelopmentEnvironment(): boolean {
    return process.env.NODE_ENV === 'development' || app?.isPackaged === false
  }

  private getBaseDataDir(): string {
    const baseDir = this.isDevelopmentEnvironment()
      ? this.getDevelopmentBaseDataDir()
      : app.getPath('userData')

    return this.ensureDir(baseDir)
  }

  private getDevelopmentBaseDataDir(): string {
    const developmentRoot = join(process.cwd(), StoragePaths.DEV_ROOT_DIR)
    if (
      process.env.VELAROS_SELF_ITERATION_TARGET === '1' ||
      process.env.VELAROS_RUNTIME_TARGET === '1'
    ) {
      return join(developmentRoot, StoragePaths.SELF_ITERATION_TARGET_DATA_DIR)
    }

    return developmentRoot
  }

  getConfigDir(): string {
    const sharedTargetConfigDir = this.getRuntimeTargetSharedConfigDir()

    if (sharedTargetConfigDir) {
      return this.ensureDir(sharedTargetConfigDir)
    }

    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.CONFIG_DIR))
  }

  private getRuntimeTargetSharedConfigDir(): string {
    if (
      process.env.VELAROS_SELF_ITERATION_TARGET !== '1' &&
      process.env.VELAROS_RUNTIME_TARGET !== '1'
    ) {
      return ''
    }

    return (
      process.env.VELAROS_SELF_ITERATION_SHARED_CONFIG_DIR?.trim() ||
      process.env.VELAROS_RUNTIME_TARGET_SHARED_CONFIG_DIR?.trim() ||
      ''
    )
  }

  getElectronUserDataDir(): string {
    if (this.isDevelopmentEnvironment()) {
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.ELECTRON_USER_DATA_DIR))
    }

    return this.ensureDir(app.getPath('userData'))
  }

  getRootDir(): string {
    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.APP_ROOT_DIR))
  }

  getDatabaseDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.DATABASE_DIR))
  }

  getDatabasePath(): string {
    return join(this.getDatabaseDir(), StoragePaths.DATABASE_FILE)
  }

  getFileChangeSnapshotPath(): string {
    return join(this.getRootDir(), StoragePaths.FILE_CHANGE_SNAPSHOT_FILE)
  }

  getExecutionRecordsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.EXECUTION_DIR))
  }

  getExecutionRecordsPath(): string {
    return join(this.getExecutionRecordsDir(), StoragePaths.EXECUTION_RECORDS_FILE)
  }

  getVectorDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.VECTOR_DIR))
  }

  getLanceDatabasePath(): string {
    return this.ensureDir(join(this.getVectorDir(), StoragePaths.LANCE_DATABASE_DIR))
  }

  getLogsDir(): string {
    if (this.isDevelopmentEnvironment()) {
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.LOGS_DIR))
    }

    return this.ensureDir(app.getPath('logs'))
  }

  getMainLogPath(): string {
    return join(this.getLogsDir(), 'main.log')
  }

  getSessionWorkspacePath(sessionId: string): string {
    const digest = createHash('sha1').update(sessionId).digest('hex').slice(0, 12)
    return join(this.getRootDir(), StoragePaths.SESSION_WORKSPACE_DIR, `session-${digest}`)
  }

  getSessionWorkspaceDir(sessionId: string): string {
    return this.ensureDir(this.getSessionWorkspacePath(sessionId))
  }

  getSessionBrowserWorkspacesPath(sessionId: string): string {
    return join(
      this.getSessionWorkspacePath(sessionId),
      WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES
    )
  }

  getSessionBrowserWorkspacesDir(sessionId: string): string {
    return this.ensureDir(this.getSessionBrowserWorkspacesPath(sessionId))
  }

  getSessionBrowserSiteWorkspacePath(sessionId: string, url: string): string {
    return join(
      this.getSessionBrowserWorkspacesPath(sessionId),
      this.getBrowserWorkspaceDirectoryName(url)
    )
  }

  getSessionBrowserSiteWorkspaceDir(sessionId: string, url: string): string {
    return this.ensureDir(this.getSessionBrowserSiteWorkspacePath(sessionId, url))
  }

  private getBrowserWorkspaceDirectoryName(url: string): string {
    const siteKey = this.normalizeBrowserWorkspaceSiteKey(url)
    const digest = createHash('sha1').update(siteKey).digest('hex').slice(0, 10)
    const readableName =
      siteKey
        .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase()
        .slice(0, 48) || 'site'

    return `${readableName}-${digest}`
  }

  private normalizeBrowserWorkspaceSiteKey(url: string): string {
    const rawUrl = url.trim()
    if (!rawUrl) {
      throw new AppError('VALIDATION', '浏览器工作区 URL 不能为空')
    }

    const normalizedUrl = this.parseBrowserWorkspaceUrl(rawUrl)

    if (this.isLocalBrowserUrl(normalizedUrl)) {
      return `local://${normalizedUrl.host.toLowerCase()}`
    }

    if (
      (normalizedUrl.protocol === 'http:' || normalizedUrl.protocol === 'https:') &&
      normalizedUrl.hostname
    ) {
      const siteHost = this.getBrowserSiteHost(normalizedUrl.hostname)
      if (siteHost) {
        return `site://${siteHost}${normalizedUrl.port ? `:${normalizedUrl.port}` : ''}`
      }
    }

    normalizedUrl.hash = ''
    normalizedUrl.search = ''
    return normalizedUrl.toString().toLowerCase()
  }

  private parseBrowserWorkspaceUrl(url: string): URL {
    const candidate = BrowserExplicitSchemePattern.test(url)
      ? url
      : `${BrowserLocalAddressPattern.test(url) ? 'http' : 'https'}://${url}`

    try {
      return new URL(candidate)
    } catch (error) {
      throw new AppError('VALIDATION', `无效的浏览器 URL：${url}`, error)
    }
  }

  private isLocalBrowserUrl(url: URL): boolean {
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    )
  }

  private getBrowserSiteHost(hostname: string): string | null {
    const host = hostname.toLowerCase().replace(/^www\./, '')
    if (!host) {
      return null
    }

    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
      return host
    }

    const labels = host.split('.').filter(Boolean)
    if (labels.length <= 2) {
      return host
    }

    const suffix = labels.slice(-2).join('.')
    if (BrowserMultiPartPublicSuffixes.has(suffix) && labels.length >= 3) {
      return labels.slice(-3).join('.')
    }

    return labels.slice(-2).join('.')
  }
}

export const storagePathService = new StoragePathService()
export type { StoragePathService }
