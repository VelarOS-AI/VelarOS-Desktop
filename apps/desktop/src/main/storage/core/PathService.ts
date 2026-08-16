import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
  getBrowserSiteHost,
  getBrowserUrlCandidate,
  isLocalBrowserUrl,
} from '@velaros-ai/browser/core'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'
import electron from 'electron'

import { StoragePaths } from '@shared/constants/storage'
import { PetModId } from '@shared/pet/PetMod'

import { env } from '../../EnvSchema'

import { resolveDataRoot } from './DataRootResolver'
import { Singleton } from './Singleton'

const { app } = electron

/**
 * 执行观测账本（旁账本）分区目录名，位于 chat 存储根下、与会话账本 ledger/ **平行**
 * （storage/chat/execution-spans/<sessionId>.jsonl）。观测数据高频、可裁剪、非上下文权威，
 * 走独立分区、不挤会话账本写路径（宪章 §14「脊柱 = 会话账本 + 执行账本」）。dir 名内联于本壳层
 * 而不进 @velaros-ai/core StoragePaths（那是簇外常量；此分区是 desktop 宿主装配决定）。
 */
const EXECUTION_SPANS_LEDGER_DIR = 'execution-spans'

/**
 * 存储路径服务。
 *
 * 集中生成配置、数据库、日志、向量库、执行记录、隐藏系统工作区和浏览器工作区路径。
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
  /** 数据根解析一次即缓存：解析次序（flag/env/平台默认）在进程内稳定。 */
  private resolvedDataRootDir: Nullable<string> = null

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
    if (existsSync(path)) return path
    try {
      mkdirSync(path, { recursive: true })
    } catch (error) {
      this.log.warn('创建目录失败，仍返回原路径', { path, error })
    }
    return path
  }

  /** 判断是否处于开发环境，开发环境会把数据放到项目内的 dev storage。 */
  private isDevelopmentEnvironment(): boolean {
    return env.NODE_ENV === 'development' || !app?.isPackaged
  }

  /** 获取应用数据根目录，经 DataRootResolver 单源解析（flag > env > 平台默认）后缓存。 */
  private getBaseDataDir(): string {
    if (this.resolvedDataRootDir) return this.resolvedDataRootDir

    const resolved = resolveDataRoot({
      argv: process.argv,
      env: process.env,
      platformDefault: this.getPlatformDefaultDataRoot(),
    })
    this.resolvedDataRootDir = this.ensureDir(resolved)
    return this.resolvedDataRootDir
  }

  /** 平台默认数据根（Electron 专属值，作为 resolver 的默认注入）：prod=userData，dev=cwd/.data。 */
  private getPlatformDefaultDataRoot(): string {
    return this.isDevelopmentEnvironment()
      ? this.getDevelopmentBaseDataDir()
      : app.getPath('userData')
  }

  /** 获取开发环境数据根。 */
  private getDevelopmentBaseDataDir(): string {
    return join(process.cwd(), StoragePaths.DEV_ROOT_DIR)
  }

  /** 配置文件目录。 */
  public getConfigDir(): string {
    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.CONFIG_DIR))
  }

  /** Electron userData 目录，开发环境下使用隔离目录。 */
  public getElectronUserDataDir(): string {
    if (this.isDevelopmentEnvironment())
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.ELECTRON_USER_DATA_DIR))

    return this.ensureDir(app.getPath('userData'))
  }

  /** 应用主存储根目录。 */
  public getRootDir(): string {
    return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.APP_ROOT_DIR))
  }

  /** 数据根目录（进程级 lockfile 等运行期文件的父级）：prod=userData，dev=cwd/.data。 */
  public getDataRootDir(): string {
    return this.getBaseDataDir()
  }

  /** VelarOS Cloud 设备身份、登录会话与离线授权的单一加密状态文件。 */
  public getCloudAccountSessionPath(): string {
    return join(this.getRootDir(), 'cloud-account-session.bin')
  }

  /** v2 遗留安装身份路径；迁移到单一加密状态后删除。 */
  public getCloudInstallationIdentityPath(): string {
    return join(this.getRootDir(), 'cloud-installation-identity.bin')
  }

  /** 桌宠 Mod 的长期实时语音 API Key；密文仍只由主进程解密。 */
  public getRealtimeAudioCredentialPath(): string {
    return join(this.getModDataDir(PetModId), 'realtime-audio-credential.bin')
  }

  /** Mod 化之前的实时语音密钥位置；只作为一次性迁移读源。 */
  public getLegacyRealtimeAudioCredentialPath(): string {
    return join(this.getRootDir(), 'realtime-audio-credential.bin')
  }

  /** 网页 Agent 桥的设备级恢复令牌；使用系统安全存储加密。 */
  public getExternalAgentBridgeCredentialPath(): string {
    return join(this.getRootDir(), 'external-agent-bridge-credential.bin')
  }

  /** 单台远程能力节点的设备私钥；使用系统安全存储加密。 */
  public getRemoteHostCredentialPath(hostId: string): string {
    return join(this.getRootDir(), 'remote-hosts', `${hostId}.bin`)
  }

  /** 桌宠 Mod 的主动陪伴决策/冷却账本。 */
  public getPetProactiveStatePath(): string {
    return join(this.getModDataDir(PetModId), 'proactive-state.json')
  }

  /** Mod 化之前的主动陪伴账本位置；只作为一次性迁移读源。 */
  public getLegacyPetProactiveStatePath(): string {
    return join(this.getRootDir(), 'pet-proactive-state.json')
  }

  /** 桌宠 Mod 的窗口状态（常驻位、位置、语言、首次介绍）。 */
  public getPetWindowStatePath(): string {
    return join(this.getModDataDir(PetModId), 'window-state.json')
  }

  /** Mod 化之前 WindowManager 直接写在 Electron userData 下的窗口状态。 */
  public getLegacyPetWindowStatePath(): string {
    return join(app.getPath('userData'), 'pet-window.json')
  }

  /** 逐会话的「自动记忆」覆盖账本（表里没有 = 跟随全局采集开关）。 */
  public getSessionMemoryCapturePath(): string {
    return join(this.getRootDir(), 'session-memory-capture.json')
  }

  /** 已验签 Desktop 路由清单的本机缓存。 */
  public getDesktopRoutingManifestPath(market: 'cn' | 'global'): string {
    return join(this.getRootDir(), `desktop-routing-${market}.json`)
  }

  /** 驻留迁移事件日志目录（上下文治理 v2）。 */
  public getContextMigrationsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.CONTEXT_MIGRATIONS_DIR))
  }

  /** SQLite 数据库目录。 */
  public getDatabaseDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.DATABASE_DIR))
  }

  /** SQLite 数据库文件路径。 */
  public getDatabasePath(): string {
    return join(this.getDatabaseDir(), StoragePaths.DATABASE_FILE)
  }

  /**
   * 数据库文件是否已经存在（**不创建、不打开**）。
   *
   * 「这台机器以前跑过吗」是一个存量判据，配置迁移要用它决定搬迁方向。存在性检查归存储层
   * ——main 下的持久化文件访问只在 `storage/` 里发生，别处拿这个布尔就够了。
   */
  public hasDatabaseFile(): boolean {
    return existsSync(this.getDatabasePath())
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

  /** 定时任务运行 transcript 目录（每个 runId 一个 JSON 文件）。 */
  public getScheduledTaskRunsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.SCHEDULED_TASK_RUNS_DIR))
  }

  /** 单次定时任务运行 transcript 的文件路径。runId 已是 UUID，无需再清洗。 */
  public getScheduledTaskRunTranscriptPath(runId: string): string {
    return join(this.getScheduledTaskRunsDir(), `${runId}.json`)
  }

  /** 定时任务执行账本目录（每个 taskId 一个子目录）。 */
  public getScheduledTaskLedgersDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.SCHEDULED_TASK_LEDGERS_DIR))
  }

  /** 单个定时任务的执行账本路径。 */
  public getScheduledTaskLedgerPath(taskId: string): string {
    return join(
      this.getScheduledTaskLedgersDir(),
      this.getSafeStorageSegment(taskId, 'task'),
      'memory.md'
    )
  }

  /** 用户下载安装的资源插件根目录（resolver 额外扫描根，结构 <tool>/<pkg>）。 */
  public getPluginResourcesDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.PLUGIN_RESOURCES_DIR))
  }

  /** 用户按需下载的 workbench 语法插件根目录（结构 <id>/index.js，由 velaros-grammar:// 协议读取）。 */
  public getLanguageGrammarsDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.LANGUAGE_GRAMMARS_DIR))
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
      join(this.getRootDir(), StoragePaths.MOD_DATA_DIR, this.getSafeStorageSegment(modId, 'mod'))
    )
  }

  /** mod 注册表状态文件（启停位 + 外部 pack 目录登记）。 */
  public getModRegistryPath(): string {
    return join(this.getModPacksDir(), StoragePaths.MOD_REGISTRY_FILE)
  }

  /**
   * mod 安装暂存根（市场下载 → 合成 pack → 交安装器落盘的中转站）。
   *
   * 点目录前缀是刻意的：安装器扫描 legacy 平铺 pack 时跳过 dot-prefixed 目录，暂存中的半成品
   * 因此永远不会被当成一个已装 pack 读进清单。
   */
  public getModStagingDir(): string {
    return this.ensureDir(join(this.getModPacksDir(), StoragePaths.MOD_STAGING_DIR))
  }

  /** 向量存储目录。 */
  public getVectorDir(): string {
    return this.ensureDir(join(this.getRootDir(), StoragePaths.VECTOR_DIR))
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
      this.getSafeStorageSegment(origin, 'site')
    )
  }

  /**
   * 记忆派生索引目录（每个派生后端一个子目录）。
   *
   * 与知识库的 `getVectorDir()` 分开：那是知识切片的 LanceDB 领地，这里是记忆的派生物。
   * 独立目录是 §3.7 `orphaned-but-preserved` 的落盘形态——「卸载派生索引」在文件系统上就是
   * 删掉这一个目录，权威 markdown 与 SQLite 记忆树都不在其中。
   */
  public getMemoryDerivedIndexDir(backendId: string): string {
    return this.ensureDir(
      join(
        this.getRootDir(),
        StoragePaths.MEMORY_DERIVED_INDEX_DIR,
        this.getSafeStorageSegment(backendId, 'backend')
      )
    )
  }

  /** LanceDB 数据库目录。 */
  public getLanceDatabasePath(): string {
    return this.ensureDir(join(this.getVectorDir(), StoragePaths.LANCE_DATABASE_DIR))
  }

  /** 日志目录；生产环境使用 Electron logs 目录。 */
  public getLogsDir(): string {
    if (this.isDevelopmentEnvironment())
      return this.ensureDir(join(this.getBaseDataDir(), StoragePaths.LOGS_DIR))

    return this.ensureDir(app.getPath('logs'))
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
    const digest = createHash('sha1').update(resolve(sourceRoot)).digest('hex').slice(0, 12)
    return this.ensureDir(
      join(this.getRootDir(), StoragePaths.SANDBOX_WORKTREE_DIR, `repo-${digest}`)
    )
  }

  /**
   * chat 存储根：folders.json 注册表 + sessions/<memberId>/ 成员目录。
   * 成员目录内四分区：archive/（app 私有存档）、workspace/（system 执行根）、browser/<site>/、
   * engine/（外部 agent 引擎 turn WAL 与挂起审批）。
   */
  public getChatDir(): string {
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

  /**
   * WS2 阶段 B 会话账本影子分区里单会话账本文件路径（storage/chat/ledger/<sessionId>.jsonl）。
   * 与 sessions 分区物理隔离；影子镜像单写者，SessionStore 自建父目录，此处仅拼路径不建目录。
   */
  public getChatLedgerPath(sessionId: string): string {
    return join(
      this.getChatLedgerPartitionPath(),
      `${this.getSafeStorageSegment(sessionId, 'session')}.jsonl`
    )
  }

  /** 会话账本影子分区目录路径（枚举/清理孤儿用，不建目录）。 */
  public getChatLedgerPartitionPath(): string {
    return join(this.getRootDir(), StoragePaths.CHAT_DIR, StoragePaths.CHAT_LEDGER_DIR)
  }

  /** 执行观测 + prompt 审计分区目录路径（枚举/清理孤儿用，不建目录）。 */
  public getExecutionSpanPartitionPath(): string {
    return join(this.getRootDir(), StoragePaths.CHAT_DIR, EXECUTION_SPANS_LEDGER_DIR)
  }

  /**
   * 单会话执行观测账本（旁账本）文件路径（storage/chat/execution-spans/<sessionId>.jsonl）。
   * 与会话账本 ledger/ 分区物理平行；ExecutionSpanLedger 自建父目录，此处仅拼路径不建目录。
   */
  public getExecutionSpanLedgerPath(sessionId: string): string {
    return join(
      this.getExecutionSpanPartitionPath(),
      `${this.getSafeStorageSegment(sessionId, 'session')}.jsonl`
    )
  }

  /**
   * 单会话 D3 prompt 审计侧信道文件路径（storage/chat/execution-spans/<sessionId>.prompts.jsonl）。
   * 与执行 span 账本物理平行、更重（系统提示词全文）；span 用 requestFingerprint 关联回本审计记录。
   */
  public getPromptAuditLedgerPath(sessionId: string): string {
    return join(
      this.getExecutionSpanPartitionPath(),
      `${this.getSafeStorageSegment(sessionId, 'session')}.prompts.jsonl`
    )
  }

  /** 成员会话目录名：直接用内部生成的 sessionId，仅做文件名安全清洗。 */
  private getMemberSessionDirectoryName(sessionId: string): string {
    return this.getSafeStorageSegment(sessionId, 'session')
  }

  private getSafeStorageSegment(value: string, fallbackPrefix: string): string {
    const sanitized = value
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/gu, '-')
      .replace(/^[.-]+|[.-]+$/gu, '')
    if (sanitized) return sanitized

    const digest = createHash('sha1').update(value).digest('hex').slice(0, 12)
    return `${fallbackPrefix}-${digest}`
  }

  /** 成员会话容器目录路径（archive/workspace/browser 的父级）。 */
  public getMemberSessionPath(sessionId: string): string {
    return join(this.getChatSessionsPath(), this.getMemberSessionDirectoryName(sessionId))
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

  /** 确保并返回 system 空间执行根目录。 */
  public getSessionScratchDir(sessionId: string): string {
    return this.ensureDir(this.getSessionScratchPath(sessionId))
  }

  /** session 下浏览器 workspace 根路径（workspace/ 的兄弟目录，不在 system 执行根内）。 */
  public getSessionBrowserWorkspacesPath(sessionId: string): string {
    return join(this.getMemberSessionPath(sessionId), StoragePaths.CHAT_SESSION_BROWSER_DIR)
  }

  /** 确保并返回 session 下浏览器 workspace 根目录。 */
  public getSessionBrowserWorkspacesDir(sessionId: string): string {
    return this.ensureDir(this.getSessionBrowserWorkspacesPath(sessionId))
  }

  /** session 下外部 agent 引擎分区路径（archive/workspace/browser 的兄弟目录）。 */
  public getSessionEnginePath(sessionId: string): string {
    return join(this.getMemberSessionPath(sessionId), StoragePaths.CHAT_SESSION_ENGINE_DIR)
  }

  /** 确保并返回 session 下外部 agent 引擎分区目录。 */
  public getSessionEngineDir(sessionId: string): string {
    return this.ensureDir(this.getSessionEnginePath(sessionId))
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

  /**
   * 某个网站的**全局**浏览器 workspace 路径（跨会话共享，按站点 key 分格）。
   *
   * 目录名与会话内那份逐字一致（同一个 {@link getBrowserWorkspaceDirectoryName}），
   * 于是「同一个站点」在新旧两处落到同名目录，读时回退不需要第二套映射规则。
   */
  public getBrowserSiteWorkspacePath(url: string): string {
    return join(
      this.getRootDir(),
      StoragePaths.BROWSER_SITES_DIR,
      this.getBrowserWorkspaceDirectoryName(url)
    )
  }

  /** 确保并返回某个网站的全局浏览器 workspace 目录。 */
  public getBrowserSiteWorkspaceDir(url: string): string {
    return this.ensureDir(this.getBrowserSiteWorkspacePath(url))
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

    if (isLocalBrowserUrl(normalizedUrl)) return `local://${normalizedUrl.host.toLowerCase()}`

    if (
      (normalizedUrl.protocol === 'http:' || normalizedUrl.protocol === 'https:') &&
      normalizedUrl.hostname
    ) {
      const siteHost = getBrowserSiteHost(normalizedUrl.hostname)
      if (siteHost) return `site://${siteHost}${normalizedUrl.port ? `:${normalizedUrl.port}` : ''}`
    }

    normalizedUrl.hash = ''
    normalizedUrl.search = ''
    return normalizedUrl.toString().toLowerCase()
  }

  /** 解析用户输入 URL；缺 scheme 时本地地址默认 http，其他默认 https。 */
  private parseBrowserWorkspaceUrl(url: string): URL {
    const candidate = getBrowserUrlCandidate(url)

    try {
      return new URL(candidate)
    } catch (error) {
      throw new AppError('VALIDATION', `无效的浏览器 URL：${url}`, error)
    }
  }
}

export const storagePathService = new StoragePathService()
export type { StoragePathService }
