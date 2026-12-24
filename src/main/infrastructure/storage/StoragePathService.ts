import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

import { logRuntime } from '@velaros-ai/velaros/core/logger'

import { StoragePaths } from '@shared/constants/storage'

import { getBrowserWorkspaceDirectoryName, sha256Hex } from '../../utils/storage'

/** 宿主决定目录来源；读取 app 路径延迟到启动设置完成之后。 */
interface StoragePathOptions {
  readonly development: boolean
  dataRoot(): string
  appPath(name: 'userData' | 'appData' | 'logs'): string
}

/** Desktop 产品数据布局；Path 只计算路径，Dir 会尽力创建所需目录。 */
export interface StoragePathServiceApi {
  getConfigDir(): string
  getElectronUserDataDir(): string
  getDataRootDir(): string
  getCanonicalDataRootDir(): string
  getConversationRuntimeDir(): string
  getCredentialStorageKeyPath(): string
  getCloudAccountSessionPath(): string
  getDesktopRoutingManifestPath(market: 'cn' | 'global'): string
  getMemoryDir(): string
  getLogsDir(): string
  getMainLogPath(): string
  getChatFoldersRegistryPath(): string
  getChatSessionsPath(): string
  getSessionPath(sessionId: string): string
  getSessionArchivePath(sessionId: string): string
  getSessionArchiveDir(sessionId: string): string
  getSessionScratchPath(sessionId: string): string
  getBrowserSiteWorkspacePath(url: string): string
  getBrowserUserScriptsPath(): string
  getWebEngineBackoffPath(): string
}

class StoragePathService implements StoragePathServiceApi {
  private logInstance: Nullable<ReturnType<typeof logRuntime.tag>> = null
  private resolvedDataRootDir: Nullable<string> = null

  public constructor(private readonly options: StoragePathOptions) {}

  private get log(): ReturnType<typeof logRuntime.tag> {
    return (this.logInstance ??= logRuntime.tag('StoragePathService'))
  }

  private ensureDir(path: string): string {
    if (existsSync(path)) return path
    try {
      mkdirSync(path, { recursive: true })
    } catch (error) {
      this.log.warn('failed to create storage directory', { path, error })
    }
    return path
  }

  private getBaseDataDir(): string {
    return (this.resolvedDataRootDir ??= this.ensureDir(this.options.dataRoot()))
  }

  /** 配置文件目录。 */
  public getConfigDir(): string {
    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.CONFIG_DIR))
  }

  /** Electron userData 目录，开发环境下使用隔离目录。 */
  public getElectronUserDataDir(): string {
    if (this.options.development)
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.ELECTRON_USER_DATA_DIR))

    return this.ensureDir(this.options.appPath('userData'))
  }

  /** 应用主存储根目录。 */
  private getRootDir(): string {
    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.APP_ROOT_DIR))
  }

  /** 产品数据根目录，也是进程级锁的父目录。 */
  public getDataRootDir(): string {
    return this.getBaseDataDir()
  }

  /** 用于本机资源授权，指向同一数据根的符号链接具有相同身份。 */
  public getCanonicalDataRootDir(): string {
    return realpathSync.native(this.getDataRootDir())
  }

  /** Platform 状态归当前数据根所有，与开发目录和显式隔离配置一起回收。 */
  public getConversationRuntimeDir(): string {
    return join(this.getRootDir(), 'platform')
  }

  /** 应用私有凭据主密钥；不使用操作系统钥匙串。 */
  public getCredentialStorageKeyPath(): string {
    return join(this.getRootDir(), 'credential-storage.key')
  }

  /** VelarOS Cloud 设备身份、登录会话与离线授权的本地凭据状态。 */
  public getCloudAccountSessionPath(): string {
    return join(this.getRootDir(), 'cloud-account-state.local-v1.bin')
  }

  /** 已验签 Desktop 路由清单的本机缓存。 */
  public getDesktopRoutingManifestPath(market: 'cn' | 'global'): string {
    return join(this.getRootDir(), `desktop-routing-${market}.json`)
  }

  /**
   * 长期记忆库的根目录：一个作用域一个子目录，一条记忆一个 Markdown 文件（Platform ADR 0010）。
   * 本机用户首次绑定时为此目录签发稳定的记忆身份。
   */
  public getMemoryDir(): string {
    return join(this.getRootDir(), StoragePaths.LONG_TERM_MEMORY_DIR)
  }

  /** 日志目录；生产环境使用 Electron logs 目录。 */
  public getLogsDir(): string {
    if (this.options.development)
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.LOGS_DIR))

    return this.ensureDir(this.options.appPath('logs'))
  }

  /** 主进程日志路径。 */
  public getMainLogPath(): string {
    return join(this.getLogsDir(), 'main.log')
  }

  /**
   * 会话存储根：folders.json 注册表 + sessions/<会话身份哈希>/ 会话目录。
   * 每个会话包含 archive/（产品存档）和 workspace/（基础执行目录）。
   */
  private getChatDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.CHAT_DIR))
  }

  /** folder 注册表文件路径（虚拟文件夹唯一落盘形态）。 */
  public getChatFoldersRegistryPath(): string {
    return join(this.getChatDir(), StoragePaths.CHAT_FOLDERS_FILE)
  }

  /** 所有会话目录的父路径（枚举用，不建目录）。 */
  public getChatSessionsPath(): string {
    return join(this.getRootDir(), StoragePaths.CHAT_DIR, StoragePaths.CHAT_SESSIONS_DIR)
  }

  /** 使用规范身份的完整哈希，避免路径清洗和文件系统大小写规则合并不同会话。 */
  public getSessionPath(sessionId: string): string {
    return join(this.getChatSessionsPath(), sha256Hex(sessionId.trim()))
  }

  /** 产品存档路径（manifest、消息、载荷和索引），与默认执行目录分开保存。 */
  public getSessionArchivePath(sessionId: string): string {
    return join(this.getSessionPath(sessionId), StoragePaths.CHAT_SESSION_ARCHIVE_DIR)
  }

  /** 确保并返回会话存档目录。 */
  public getSessionArchiveDir(sessionId: string): string {
    return this.ensureDir(this.getSessionArchivePath(sessionId))
  }

  /** 会话固定的基础执行目录路径。 */
  public getSessionScratchPath(sessionId: string): string {
    return join(this.getSessionPath(sessionId), StoragePaths.CHAT_SESSION_SCRATCH_DIR)
  }

  /**
   * 某个网站的**全局**浏览器 workspace 路径（跨会话共享，按站点 key 分格）。
   */
  public getBrowserSiteWorkspacePath(url: string): string {
    return join(
      this.getRootDir(),
      StoragePaths.BROWSER_SITES_DIR,
      getBrowserWorkspaceDirectoryName(url)
    )
  }

  /** 浏览器用户脚本的**全局**目录：索引与代码跨站点、跨会话共用。 */
  public getBrowserUserScriptsPath(): string {
    return join(
      this.getRootDir(),
      StoragePaths.BROWSER_SITES_DIR,
      StoragePaths.BROWSER_USER_SCRIPTS_DIR
    )
  }

  /** 网页搜索的搜索引擎退避记忆文件（全局一份）。 */
  public getWebEngineBackoffPath(): string {
    return join(this.getRootDir(), StoragePaths.WEB_ENGINE_BACKOFF_FILE)
  }
}

/** 创建宿主路径所有者，路径解析结果在实例生命周期内固定。 */
export function createStoragePathService(options: StoragePathOptions): StoragePathServiceApi {
  return new StoragePathService(options)
}
