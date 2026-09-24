import { homedir } from 'node:os'
import { join } from 'node:path'
import { velarosSharedResources } from '@velaros-ai/core/platform/shared-resources'
import BetterSqlite3 from 'better-sqlite3'
import electron from 'electron'
import { MemoryConfig, StoragePaths } from '@shared/constants/storage'
import { createDataRootLock } from '../../infrastructure/storage/DataRootLock'
import { createProjectDirectoryStore } from '../../infrastructure/storage/ProjectDirectoryStore'
import { createDatabaseManager } from '../../infrastructure/storage/DatabaseManager'
import { createDatabaseMigrations } from '../../infrastructure/storage/DatabaseMigrations'
import { createFileSecureStorage } from '../../infrastructure/storage/FileSecureStorage'
import { createDataRootSchemaGuard } from '../../infrastructure/storage/DataRootSchemaGuard'
import { createStoragePathService } from '../../infrastructure/storage/StoragePathService'
import { resolveDataRoot } from '../../domain/rules/StorageRules'
import { Log } from '@velaros-ai/core'
import { StorageMigrations } from '../../infrastructure/storage/Migrations'
import { StreamRecoveryStore } from '../../application/state/StreamRecoveryStore'
import { StreamRecoveryFileName } from '../../domain/rules/StreamingRules'
import { CommandOutputStore } from '../../application/state/CommandOutputStore'
import { createHttpClient } from '../../infrastructure/network/HttpClient'
import { createShellEnvironment } from '@velaros-ai/velaros/shell/local'
import { createComputerHelperLocator } from '@velaros-ai/velaros/computer'
import { createMarkItDownLocator } from '@velaros-ai/velaros/office'
import { AppResourceRuntimeRegistry } from '../../infrastructure/resources/AppResourceRuntimeRegistry'
import { ChatGptPluginResolver } from '../../infrastructure/resources/ChatGptPluginResolver'
import { CodeGraphBinaryResolver } from '../../infrastructure/resources/CodeGraphBinaryResolver'
import { ModulePluginResolver, WhisperRuntimeResolver } from '../../infrastructure/resources/ResourceResolvers'
/** 产品默认项目容器；用户目录由宿主选择，创建与名称校验由存储持有。 */
export const projectDirectoryStore = createProjectDirectoryStore(join(homedir(), 'VelarOSProjects'))

const { app } = electron

const development = process.env.NODE_ENV === 'development' || !app?.isPackaged

/** 启动组装持有进程唯一的路径实例，所有存储调用方共用相同的数据根。 */
export const storagePathService = createStoragePathService({
  development,
  dataRoot: () =>
    resolveDataRoot({
      argv: process.argv,
      env: process.env,
      cwd: process.cwd(),
      platformDefault: development
        ? join(process.cwd(), StoragePaths.DEV_ROOT_DIR)
        : app.getPath('userData'),
    }),
  appPath: (name) => app.getPath(name),
  sharedResourcesRoot: () => velarosSharedResources.resourcesRoot(),
})

export const dataRootLock = createDataRootLock({
  dataRoot: () => storagePathService.getDataRootDir(),
  version: () => app.getVersion(),
  openConnection: (path) => new BetterSqlite3(path, { timeout: 0 }),
})

export const dataRootSchemaGuard = createDataRootSchemaGuard({
  filePath: () => join(storagePathService.getDataRootDir(), 'run', 'schema-generation.json'),
  version: () => app.getVersion(),
  supportedGeneration: 1,
})

/** 数据库连接在首次业务访问时打开，产品表清单从启动组装注入。 */
export const databaseManager = createDatabaseManager({
  open: () =>
    new BetterSqlite3(storagePathService.getDatabasePath(), {
      timeout: MemoryConfig.SQLITE_BUSY_TIMEOUT_MS,
    }),
  initialize: (database) => {
    database.pragma('foreign_keys = ON')
    database.pragma('journal_mode = WAL')
    database.pragma('synchronous = NORMAL')
    database.pragma('temp_store = MEMORY')
    createDatabaseMigrations(database, StorageMigrations).migrate()
  },
})

export const appLocalSecureStorage = createFileSecureStorage(() =>
  storagePathService.getCredentialStorageKeyPath()
)

/** 窗口关闭并完成同步落盘后，先关数据库再释放目录所有权；关闭失败留给退出事件重试。 */
export function closeStorage(): void {
  try {
    databaseManager.close()
    dataRootLock.release()
  } catch (error) {
    Log.tag('StorageShutdown').warn('failed to close application storage', { error })
  }
}

/** 应用唯一恢复日志所有者，主聊天、外部引擎与后台任务共用。 */
export const streamRecoveryStore = new StreamRecoveryStore({
  pathOf: (sessionId) =>
    join(storagePathService.getSessionArchivePath(sessionId), StreamRecoveryFileName),
  sessionsRoot: () => storagePathService.getChatSessionsPath(),
  reportError: (error, sessionId) =>
    Log.tag('StreamRecovery').error('聊天流持久化或恢复失败', { error, sessionId }),
})

/** 命令输出文件、活动写入器与清理任务由应用统一持有。 */
export const commandOutputStore = new CommandOutputStore()

/** 生产 Fetch 由启动组装绑定，账号与嵌入请求共用相同的 Cloud 错误语义。 */
export const httpClient = createHttpClient()

/** 应用持有共享登录环境，工作区、Git 与外部 CLI 只借用读取。 */
export const shellEnvironment = createShellEnvironment()

/** 进程资源状态和 Platform 定位器共同持有同一个注册表。 */
export const appResourceRuntime = new AppResourceRuntimeRegistry()

export const computerHelperLocator = createComputerHelperLocator({ resources: appResourceRuntime })

export const markItDownLocator = createMarkItDownLocator({ resources: appResourceRuntime })

export const codeGraphBinaryResolver = new CodeGraphBinaryResolver({ resources: appResourceRuntime })

const resourceRoots = () => appResourceRuntime.extraResourceRoots()

export const lanceDbPluginResolver = new ModulePluginResolver({
  directory: 'lancedb',
  moduleRelativePath: 'node_modules/@lancedb/lancedb/dist/index.js',
  resourceRoots,
  isDisabled: () => appResourceRuntime.isDisabled('lancedb'),
})

export const claudeAgentPluginResolver = new ModulePluginResolver({
  directory: 'claude-agent',
  moduleRelativePath: 'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs',
  commandRelativePath: `node_modules/@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === 'win32' ? '.exe' : ''}`,
  resourceRoots,
  isDisabled: () => appResourceRuntime.isDisabled('claude-agent'),
})

const CodexTargetTriple: Readonly<Record<string, string>> = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'linux-x64': 'x86_64-unknown-linux-musl',
  'win32-arm64': 'aarch64-pc-windows-msvc',
  'win32-x64': 'x86_64-pc-windows-msvc',
}

const codexTargetTriple = CodexTargetTriple[`${process.platform}-${process.arch}`]

export const codexAgentPluginResolver = new ModulePluginResolver({
  directory: 'codex-agent',
  moduleRelativePath: 'node_modules/@openai/codex-sdk/dist/index.js',
  commandRelativePath: codexTargetTriple
    ? `node_modules/@openai/codex-${process.platform}-${process.arch}/vendor/${codexTargetTriple}/bin/codex${process.platform === 'win32' ? '.exe' : ''}`
    : '__unsupported_platform__',
  resourceRoots,
  isDisabled: () => appResourceRuntime.isDisabled('codex-agent'),
})

export const chatGptPluginResolver = new ChatGptPluginResolver({
  resourceRoots,
  isDisabled: () => appResourceRuntime.isDisabled('chatgpt'),
})

export const whisperRuntimeResolver = new WhisperRuntimeResolver({
  resourceRoots,
  isDisabled: () => appResourceRuntime.isDisabled('whisper'),
  platform: process.platform,
  arch: process.arch,
})
