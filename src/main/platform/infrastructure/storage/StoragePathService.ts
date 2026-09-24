import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'
import { StoragePaths } from '@shared/constants/storage'
import {
  getSafeStorageSegment,
  getBrowserWorkspaceDirectoryName,
  sha1Hex,
  sha256Hex,
} from '../../utils/storage'

/** 宿主决定目录来源；读取 app 路径延迟到启动设置完成之后。 */
export interface StoragePathOptions {
  readonly development: boolean
  dataRoot(): string
  appPath(name: 'userData' | 'appData' | 'logs'): string
  sharedResourcesRoot(): string
}

/** Desktop 产品数据布局；Path 只计算路径，Dir 会尽力创建所需目录。 */
export interface StoragePathServiceApi {
  getExecutionRecordsPath(): string
  getLanceDatabasePath(): string
  getConfigDir(): string
  getElectronUserDataDir(): string
  getDataRootDir(): string
  getConversationRuntimeDir(): string
  getCredentialStorageKeyPath(): string
  getCloudAccountSessionPath(): string
  getExternalAgentBridgeCredentialPath(): string
  getSessionMemoryCapturePath(): string
  getDesktopRoutingManifestPath(market: 'cn' | 'global'): string
  getDatabasePath(): string
  getFileChangeSnapshotPath(): string
  getScheduledTaskRunsDir(): string
  getScheduledTaskRunTranscriptPath(runId: string): string
  getScheduledTaskLedgerPath(taskId: string): string
  getVelarOSSharedResourcesDir(): string
  getSkillsDir(): string
  getAgentsDir(): string
  getModPacksDir(): string
  getModDataDir(modId: string): string
  getKernelModuleStateDatabasePath(moduleId: string): string
  getModRegistryPath(): string
  getModStagingDir(): string
  getOfficialModMarketCacheDir(): string
  getMemoryAuthorityDir(): string
  getMemorySiteScopeDir(origin: string): string
  getMemoryDerivedIndexDir(backendId: string): string
  getLogsDir(): string
  getMainLogPath(): string
  getSandboxWorktreesBaseDir(sourceRoot: string): string
  getChatFoldersRegistryPath(): string
  getChatSessionsPath(): string
  getExecutionSpanPartitionPath(): string
  getExecutionSpanLedgerPath(sessionId: string): string
  getPromptAuditLedgerPath(sessionId: string): string
  getMemberSessionPath(sessionId: string): string
  getSessionArchivePath(sessionId: string): string
  getSessionArchiveDir(sessionId: string): string
  getSessionScratchPath(sessionId: string): string
  getSessionEngineTurnWalPath(sessionId: string): string
  getBrowserSiteWorkspacePath(url: string): string
  getBrowserSiteWorkspaceDir(url: string): string
}

const EXECUTION_SPANS_LEDGER_DIR = 'execution-spans'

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

  /** 数据根目录（进程级 lockfile 等运行期文件的父级）：prod=userData，dev=cwd/.velaros/data。 */
  public getDataRootDir(): string {
    return this.getBaseDataDir()
  }

  /** ScriptAct 状态独立于业务工作区，开发数据根也只参与命名空间计算。 */
  public getConversationRuntimeDir(): string {
    const namespace = sha256Hex(this.getBaseDataDir())
    return join(this.options.appPath('appData'), 'VelarOS', 'platform', namespace)
  }

  /** 应用私有凭据主密钥；不使用操作系统钥匙串。 */
  public getCredentialStorageKeyPath(): string {
    return join(this.getRootDir(), 'credential-storage.key')
  }

  /** VelarOS Cloud 设备身份、登录会话与离线授权的本地凭据状态。 */
  public getCloudAccountSessionPath(): string {
    return join(this.getRootDir(), 'cloud-account-state.local-v1.bin')
  }

  /** 网页 Agent 桥的设备级恢复令牌；使用应用私有凭据主密钥加密。 */
  public getExternalAgentBridgeCredentialPath(): string {
    return join(this.getRootDir(), 'external-agent-bridge-credential.local-v1.bin')
  }

  /** 逐会话的「自动记忆」覆盖账本（表里没有 = 跟随全局采集开关）。 */
  public getSessionMemoryCapturePath(): string {
    return join(this.getRootDir(), 'session-memory-capture.json')
  }

  /** 已验签 Desktop 路由清单的本机缓存。 */
  public getDesktopRoutingManifestPath(market: 'cn' | 'global'): string {
    return join(this.getRootDir(), `desktop-routing-${market}.json`)
  }

  /** SQLite 数据库目录。 */
  private getDatabaseDir(): string {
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

  /** 后台执行运行时的记录文件；由执行包经宿主端口消费。 */
  public getExecutionRecordsPath(): string {
    const directory = this.ensureDir(join(this.getRootDir(), StoragePaths.EXECUTION_DIR))
    return join(directory, StoragePaths.EXECUTION_RECORDS_FILE)
  }

  /** 知识库向量索引目录；由知识包经宿主端口消费。 */
  public getLanceDatabasePath(): string {
    return this.ensureDir(
      join(this.getRootDir(), StoragePaths.VECTOR_DIR, StoragePaths.LANCE_DATABASE_DIR)
    )
  }

  /** 定时任务运行 transcript 目录（每个 runId 一个 JSON 文件）。 */
  public getScheduledTaskRunsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.SCHEDULED_TASK_RUNS_DIR))
  }

  /** 单次定时任务运行 transcript 的文件路径。runId 已是 UUID，无需再清洗。 */
  public getScheduledTaskRunTranscriptPath(runId: string): string {
    return join(this.getScheduledTaskRunsDir(), `${runId}.json`)
  }

  /** 定时任务执行账本目录（每个 taskId 一个子目录）。 */
  private getScheduledTaskLedgersDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.SCHEDULED_TASK_LEDGERS_DIR))
  }

  /** 单个定时任务的执行账本路径。 */
  public getScheduledTaskLedgerPath(taskId: string): string {
    return join(
      this.getScheduledTaskLedgersDir(),
      getSafeStorageSegment(taskId, 'task'),
      'memory.md'
    )
  }

  /** 当前系统用户下供全部 VelarOS 产品复用的资源安装根（结构 <resource-id>/<pkg>）。 */
  public getVelarOSSharedResourcesDir(): string {
    return this.ensureDir(this.options.sharedResourcesRoot())
  }

  /** 文件式技能目录（每个技能一个 markdown 文件）。 */
  public getSkillsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.SKILLS_DIR))
  }

  /** 文件式自定义子智能体目录（每个 agent 一个 markdown 文件）。 */
  public getAgentsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.AGENTS_DIR))
  }

  /** mod pack 安装根目录（每个 pack 一个子目录，内含 velaros.mod.json）。 */
  public getModPacksDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.MODS_DIR))
  }

  /** 单个 Mod 的用户数据目录；与安装产物分开，停用/升级/卸载默认都不清。 */
  public getModDataDir(modId: string): string {
    return this.ensureDir(
      join(this.getRootDir(), StoragePaths.MOD_DATA_DIR, getSafeStorageSegment(modId, 'mod'))
    )
  }

  /**
   * Kernel module 私有状态库路径。
   *
   * module id 只参与宿主生成的可读段与摘要，调用方不能提供任意路径。摘要始终存在，避免
   * `a:b` 与 `a-b` 这类清洗后同名的 module 误用同一份状态。
   */
  public getKernelModuleStateDatabasePath(moduleId: string): string {
    const normalized = moduleId.trim()
    if (!normalized) throw new AppError('VALIDATION', 'Kernel module id 不能为空')
    const digest = sha256Hex(normalized).slice(0, 16)
    const readable = getSafeStorageSegment(normalized, 'module').slice(0, 64)
    const directory = this.ensureDir(
      join(
        this.getRootDir(),
        StoragePaths.MOD_DATA_DIR,
        StoragePaths.KERNEL_MODULE_STATE_DIR,
        `${readable}-${digest}`
      )
    )
    return join(directory, 'state.sqlite')
  }

  /** mod 注册表状态文件（启停位 + 外部 pack 目录登记）。 */
  public getModRegistryPath(): string {
    return join(this.getModPacksDir(), StoragePaths.MOD_REGISTRY_FILE)
  }

  /**
   * mod 安装暂存根（市场下载 → 合成 pack → 交安装器落盘的中转站）。
   *
   * 点目录前缀让安装中的半成品与正式版本目录保持物理隔离。
   */
  public getModStagingDir(): string {
    return this.ensureDir(join(this.getModPacksDir(), StoragePaths.MOD_STAGING_DIR))
  }

  /** 官方 Mod 市场下载缓存；同 id 只保留一份待确认归档。 */
  public getOfficialModMarketCacheDir(): string {
    return this.ensureDir(join(this.getModStagingDir(), 'official-market'))
  }

  /**
   * 记忆权威层的**全局面**目录（`memory-files` 的 userData 落点，§九 9.5 双轨之一）。
   *
   * 刻意**不预建目录**：权威层是用户资产，空目录会让「我的记忆在哪」多出一个什么都没有的
   * 答案。目录由后端首次写入时物化（`MemoryFilesIo.ensureDirectory`），项目面同理。
   */
  public getMemoryAuthorityDir(): string {
    return join(this.getRootDir(), StoragePaths.MEMORY_DIR)
  }

  /**
   * 站点面记忆目录（浏览器空间按 origin 分格）。
   *
   * 站点记忆没有「仓根」可住，只能落在全局面根下；分格而不是并进全局池，是为了保住
   * 「站点记忆只在该站点召回」这条与树后端逐字一致的可见性规则。
   */
  public getMemorySiteScopeDir(origin: string): string {
    return join(
      this.getMemoryAuthorityDir(),
      StoragePaths.MEMORY_SITE_SCOPES_DIR,
      getSafeStorageSegment(origin, 'site')
    )
  }

  /**
   * 记忆派生索引目录（每个派生后端一个子目录）。
   *
   * 与知识库的向量存储分开，此处保存记忆的派生数据。
   * 独立目录是 §3.7 `orphaned-but-preserved` 的落盘形态——「卸载派生索引」在文件系统上就是
   * 删掉这一个目录，权威 markdown 与 SQLite 记忆树都不在其中。
   */
  public getMemoryDerivedIndexDir(backendId: string): string {
    return this.ensureDir(
      join(
        this.getRootDir(),
        StoragePaths.MEMORY_DERIVED_INDEX_DIR,
        getSafeStorageSegment(backendId, 'backend')
      )
    )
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
   * 任务级 sandbox worktree 的 app 受管容器目录（按源根哈希分桶）。
   * RuntimeWorkspaceStore 会在跨卷时自动回退到源根同级目录。
   */
  public getSandboxWorktreesBaseDir(sourceRoot: string): string {
    const digest = sha1Hex(resolve(sourceRoot)).slice(0, 12)
    return this.ensureDir(
      join(this.getRootDir(), StoragePaths.SANDBOX_WORKTREE_DIR, `repo-${digest}`)
    )
  }

  /**
   * chat 存储根：folders.json 注册表 + sessions/<memberId>/ 成员目录。
   * 成员目录内四分区：archive/（app 私有存档）、workspace/（system 执行根）、browser/<site>/、
   * engine/（外部 agent 引擎 turn WAL 与挂起审批）。
   */
  private getChatDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.CHAT_DIR))
  }

  /** folder 注册表文件路径（虚拟文件夹唯一落盘形态）。 */
  public getChatFoldersRegistryPath(): string {
    return join(this.getChatDir(), StoragePaths.CHAT_FOLDERS_FILE)
  }

  /** 所有成员会话容器的父目录路径（枚举用，不建目录）。 */
  public getChatSessionsPath(): string {
    return join(this.getRootDir(), StoragePaths.CHAT_DIR, StoragePaths.CHAT_SESSIONS_DIR)
  }

  /** 执行观测 + prompt 审计分区目录路径（枚举/清理孤儿用，不建目录）。 */
  public getExecutionSpanPartitionPath(): string {
    return join(this.getRootDir(), StoragePaths.CHAT_DIR, EXECUTION_SPANS_LEDGER_DIR)
  }

  /**
   * 单会话执行观测账本（旁账本）文件路径（storage/chat/execution-spans/<sessionId>.jsonl）。
   * ExecutionSpanLedger 自建父目录，此处仅拼路径不建目录。
   */
  public getExecutionSpanLedgerPath(sessionId: string): string {
    return join(
      this.getExecutionSpanPartitionPath(),
      `${getSafeStorageSegment(sessionId, 'session')}.jsonl`
    )
  }

  /**
   * 单会话 D3 prompt 审计侧信道文件路径（storage/chat/execution-spans/<sessionId>.prompts.jsonl）。
   * 与执行 span 账本物理平行、更重（系统提示词全文）；span 用 requestFingerprint 关联回本审计记录。
   */
  public getPromptAuditLedgerPath(sessionId: string): string {
    return join(
      this.getExecutionSpanPartitionPath(),
      `${getSafeStorageSegment(sessionId, 'session')}.prompts.jsonl`
    )
  }

  /** 成员会话容器目录路径（archive/workspace/browser 的父级）。 */
  public getMemberSessionPath(sessionId: string): string {
    return join(this.getChatSessionsPath(), getSafeStorageSegment(sessionId, 'session'))
  }

  /** app 私有存档区路径（聊天 manifest/消息/载荷/索引）；在模型执行根之外，天然不可见。 */
  public getSessionArchivePath(sessionId: string): string {
    return join(this.getMemberSessionPath(sessionId), StoragePaths.CHAT_SESSION_ARCHIVE_DIR)
  }

  /** 确保并返回成员存档目录。 */
  public getSessionArchiveDir(sessionId: string): string {
    return this.ensureDir(this.getSessionArchivePath(sessionId))
  }

  /** system 空间执行根路径（模型可见 scratch）。 */
  public getSessionScratchPath(sessionId: string): string {
    return join(this.getMemberSessionPath(sessionId), StoragePaths.CHAT_SESSION_SCRATCH_DIR)
  }

  /** session 下外部 agent 引擎分区路径（archive/workspace/browser 的兄弟目录）。 */
  private getSessionEnginePath(sessionId: string): string {
    return join(this.getMemberSessionPath(sessionId), StoragePaths.CHAT_SESSION_ENGINE_DIR)
  }

  /**
   * 单会话引擎 turn WAL 文件路径（<member>/engine/turns.jsonl）。
   *
   * 只拼路径不建目录：WAL 写入方在 turn 开始前自建父目录并原子落盘，读路径（重启后
   * reattach 扫描）不该因为「还没跑过引擎」而凭空造出一个空目录。
   */
  public getSessionEngineTurnWalPath(sessionId: string): string {
    return join(this.getSessionEnginePath(sessionId), 'turns.jsonl')
  }

  /**
   * 某个网站的**全局**浏览器 workspace 路径（跨会话共享，按站点 key 分格）。
   *
   * 目录名与会话内那份逐字一致（同一个站点 key 映射），
   * 同一站点在会话目录和全局目录使用相同名称。
   */
  public getBrowserSiteWorkspacePath(url: string): string {
    return join(
      this.getRootDir(),
      StoragePaths.BROWSER_SITES_DIR,
      getBrowserWorkspaceDirectoryName(url)
    )
  }

  /** 确保并返回某个网站的全局浏览器 workspace 目录。 */
  public getBrowserSiteWorkspaceDir(url: string): string {
    return this.ensureDir(this.getBrowserSiteWorkspacePath(url))
  }
}

/** 创建宿主路径所有者，路径解析结果在实例生命周期内固定。 */
export function createStoragePathService(options: StoragePathOptions): StoragePathServiceApi {
  return new StoragePathService(options)
}
