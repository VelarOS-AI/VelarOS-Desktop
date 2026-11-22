import { join } from 'node:path'

import BetterSqlite3 from 'better-sqlite3'
import electron from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import { createShellEnvironment } from '@velaros-ai/velaros/execution/local'

import { StoragePaths } from '@shared/constants/storage'

import { StreamRecoveryStore } from '../../application/state/StreamRecoveryStore'
import { resolveDataRoot } from '../../domain/rules/StorageRules'
import { StreamRecoveryFileName } from '../../domain/rules/StreamingRules'
import { createHttpClient } from '../../infrastructure/HttpClient'
import { fetchThroughSystemProxy } from '../../infrastructure/native/SystemHttpTransport'
import { createDataRootLock } from '../../infrastructure/storage/DataRootLock'
import { createFileSecureStorage } from '../../infrastructure/storage/FileSecureStorage'
import { readInstalledDataRoot } from '../../infrastructure/storage/InstalledDataLocation'
import { createStoragePathService } from '../../infrastructure/storage/StoragePathService'
import { TavilyCredentialStore } from '../../infrastructure/storage/TavilyCredentialStore'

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
      installedDataRoot: () =>
        development ? null : readInstalledDataRoot(join(app.getPath('appData'), 'VelarOS Desktop')),
      platformDefault: development
        ? join(process.cwd(), StoragePaths.DEV_ROOT_DIR)
        : app.getPath('userData'),
    }),
  appPath: (name) => app.getPath(name),
})

export const dataRootLock = createDataRootLock({
  dataRoot: () => storagePathService.getDataRootDir(),
  version: () => app.getVersion(),
  openConnection: (path) => new BetterSqlite3(path, { timeout: 0 }),
})

export const appLocalSecureStorage = createFileSecureStorage(() =>
  storagePathService.getCredentialStorageKeyPath()
)

export const tavilyCredentials = new TavilyCredentialStore(
  () => join(storagePathService.getConfigDir(), 'tavily-credential.bin'),
  appLocalSecureStorage
)

/** 窗口关闭并完成同步落盘后释放目录所有权；释放失败留给退出事件重试。 */
export function closeStorage(): void {
  try {
    dataRootLock.release()
  } catch (error) {
    Log.tag('StorageShutdown').warn('failed to close application storage', { error })
  }
}

/** 应用唯一恢复日志所有者，主聊天与后台任务共用。 */
export const streamRecoveryStore = new StreamRecoveryStore({
  pathOf: (sessionId) =>
    join(storagePathService.getSessionArchivePath(sessionId), StreamRecoveryFileName),
  sessionsRoot: () => storagePathService.getChatSessionsPath(),
  reportError: (error, sessionId) =>
    Log.tag('StreamRecovery').error('聊天流持久化或恢复失败', { error, sessionId }),
})

/** 生产 Fetch 由启动组装绑定，账号与嵌入请求共用相同的 Cloud 错误语义。 */
export const httpClient = createHttpClient(fetchThroughSystemProxy)

/** 应用持有共享登录环境，工作区、Git 与外部 CLI 只借用读取。 */
export const shellEnvironment = createShellEnvironment()
