import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import electron from 'electron'

import { StoragePaths } from '@shared/constants/storage'
import { WorkspaceInternalDirectoryNames } from '@shared/constants/workspaceVisibility'
import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'

import { env } from '../../env/schema'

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

/**
 * 存储路径服务。
 *
 * 集中生成配置、数据库、日志、向量库、执行记录、session workspace 和浏览器 workspace 路径。
 *
 * 路径方法命名约定（请保持一致，新增方法时遵循）：
 *  - getXxxPath() —— 仅拼接路径，不触发任何文件系统操作；
 *  - getXxxDir()  —— 拼接并 ensureDir(创建/确认目录存在)，目录创建失败仅 warn。
 *
 * ensureDir 失败时不再 throw：原因是 PathService 在很多 read-only 路径里被调用
 * （日志路径、备份路径预读等），单点 mkdir 失败不应拖垮整个进程；调用方在真正
 * 写文件时仍会因为目录缺失收到更精确的 ENOENT，自身具备恢复能力。
 */
class StoragePathService extends Singleton {
  private logInstance: Nullable<ReturnType<typeof logRuntime.tag>> = null

  private get log(): ReturnType<typeof logRuntime.tag> {
    if (!this.logInstance) {
      this.logInstance = logRuntime.tag('StoragePathService')
    }
    return this.logInstance
  }

  constructor() {
    super()
  }

  /** 确保目录存在并返回原路径。失败时仅记录日志，不抛错。 */
  private ensureDir(path: string): string {
    if (existsSync(path)) {
      return path
    }
    try {
      mkdirSync(path, { recursive: true })
    } catch (error) {
      this.log.warn('failed to ensure directory; returning path anyway', { path, error })
    }
    return path
  }

  /** 判断是否处于开发环境，开发环境会把数据放到项目内的 dev storage。 */
  private isDevelopmentEnvironment(): boolean {
    return env.NODE_ENV === 'development' || app?.isPackaged === false
  }

  /** 获取应用数据根目录。 */
  private getBaseDataDir(): string {
    const baseDir = this.isDevelopmentEnvironment()
      ? this.getDevelopmentBaseDataDir()
      : app.getPath('userData')

    return this.ensureDir(baseDir)
  }

  /**
   * 获取开发环境数据根。
   *
   * self-iteration/runtime target 会使用独立目录，避免目标应用和宿主开发环境互相污染。
   */
  private getDevelopmentBaseDataDir(): string {
    const developmentRoot = join(process.cwd(), StoragePaths.DEV_ROOT_DIR)
    if (env.VELAROS_SELF_ITERATION_TARGET || env.VELAROS_RUNTIME_TARGET) {
      return join(developmentRoot, StoragePaths.SELF_ITERATION_TARGET_DATA_DIR)
    }

    return developmentRoot
  }

  /** 配置文件目录。 */
  public getConfigDir(): string {
    const sharedTargetConfigDir = this.getRuntimeTargetSharedConfigDir()

    if (sharedTargetConfigDir) {
      return this.ensureDir(sharedTargetConfigDir)
    }

    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.CONFIG_DIR))
  }

  /** runtime/self-iteration target 可通过环境变量共享宿主配置目录。 */
  private getRuntimeTargetSharedConfigDir(): string {
    if (!env.VELAROS_SELF_ITERATION_TARGET && !env.VELAROS_RUNTIME_TARGET) {
      return ''
    }

    return (
      env.VELAROS_SELF_ITERATION_SHARED_CONFIG_DIR.trim() ||
      env.VELAROS_RUNTIME_TARGET_SHARED_CONFIG_DIR.trim() ||
      ''
    )
  }

  /** Electron userData 目录，开发环境下使用隔离目录。 */
  public getElectronUserDataDir(): string {
    if (this.isDevelopmentEnvironment()) {
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.ELECTRON_USER_DATA_DIR))
    }

    return this.ensureDir(app.getPath('userData'))
  }

  /** 应用主存储根目录。 */
  public getRootDir(): string {
    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.APP_ROOT_DIR))
  }

  /** SQLite 数据库目录。 */
  public getDatabaseDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.DATABASE_DIR))
  }

  /** SQLite 数据库文件路径。 */
  public getDatabasePath(): string {
    return join(this.getDatabaseDir(), StoragePaths.DATABASE_FILE)
  }

  /** 文件变更快照持久化路径。 */
  public getFileChangeSnapshotPath(): string {
    return join(this.getRootDir(), StoragePaths.FILE_CHANGE_SNAPSHOT_FILE)
  }

  /** 执行记录目录。 */
  public getExecutionRecordsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.EXECUTION_DIR))
  }

  /** 执行记录文件路径。 */
  public getExecutionRecordsPath(): string {
    return join(this.getExecutionRecordsDir(), StoragePaths.EXECUTION_RECORDS_FILE)
  }

  /** 向量存储目录。 */
  public getVectorDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.VECTOR_DIR))
  }

  /** LanceDB 数据库目录。 */
  public getLanceDatabasePath(): string {
    return this.ensureDir(join(this.getVectorDir(), StoragePaths.LANCE_DATABASE_DIR))
  }

  /** 日志目录；生产环境使用 Electron logs 目录。 */
  public getLogsDir(): string {
    if (this.isDevelopmentEnvironment()) {
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.LOGS_DIR))
    }

    return this.ensureDir(app.getPath('logs'))
  }

  /** 主进程日志路径。 */
  public getMainLogPath(): string {
    return join(this.getLogsDir(), 'main.log')
  }

  /** session workspace 基础路径；sessionId 会哈希，避免泄露原始 id 或生成非法路径。 */
  public getSessionWorkspacePath(sessionId: string): string {
    const digest = createHash('sha1').update(sessionId).digest('hex').slice(0, 12)
    return join(this.getRootDir(), StoragePaths.SESSION_WORKSPACE_DIR, `session-${digest}`)
  }

  /** 确保并返回 session workspace 目录。 */
  public getSessionWorkspaceDir(sessionId: string): string {
    return this.ensureDir(this.getSessionWorkspacePath(sessionId))
  }

  /** session 下浏览器 workspace 根路径。 */
  public getSessionBrowserWorkspacesPath(sessionId: string): string {
    return join(
      this.getSessionWorkspacePath(sessionId),
      WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES
    )
  }

  /** 确保并返回 session 下浏览器 workspace 根目录。 */
  public getSessionBrowserWorkspacesDir(sessionId: string): string {
    return this.ensureDir(this.getSessionBrowserWorkspacesPath(sessionId))
  }

  /** 某个网站对应的浏览器 workspace 路径。 */
  public getSessionBrowserSiteWorkspacePath(sessionId: string, url: string): string {
    return join(
      this.getSessionBrowserWorkspacesPath(sessionId),
      this.getBrowserWorkspaceDirectoryName(url)
    )
  }

  /** 确保并返回某个网站对应的浏览器 workspace 目录。 */
  public getSessionBrowserSiteWorkspaceDir(sessionId: string, url: string): string {
    return this.ensureDir(this.getSessionBrowserSiteWorkspacePath(sessionId, url))
  }

  /** 根据 URL 生成稳定且可读的网站 workspace 目录名。 */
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

  /**
   * 归一化浏览器网站 key。
   *
   * 本地地址按 host 区分；公网 http/https 站点按站点主域名区分；其他协议去掉 query/hash。
   */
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

  /** 解析用户输入 URL；缺 scheme 时本地地址默认 http，其他默认 https。 */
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

  /** 判断 URL 是否是本机地址。 */
  private isLocalBrowserUrl(url: URL): boolean {
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    )
  }

  /** 从 hostname 中提取站点级 host，尽量处理常见二级公共后缀。 */
  private getBrowserSiteHost(hostname: string): Nullable<string> {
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
