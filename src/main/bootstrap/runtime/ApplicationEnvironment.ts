import { electronApp, is } from '@electron-toolkit/utils'
import { IpcChannel } from '@velaros/ipc'
import { app, session, shell } from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import {
  createFileLogTransport,
  resolveDatedLogFilePath,
} from '@velaros-ai/velaros/core/logger/node'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import type { ProviderScriptRegistryApi } from '@velaros-ai/velaros/model'

import { IpcEndpoint } from '../../adapters/ipc/IpcEndpoint'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'
import { configureMacWebAuthn } from '../../infrastructure/native/PermissionsWebAuthn'
import { installSessionPermissions } from '../assembly/RendererIntegration'
import { storagePathService } from '../assembly/SharedResources'

interface ApplicationEnvironmentOptions {
  appDisplayName: string
  sessionPermissions: SessionPermissionServiceApi
  providerScriptRegistry: Pick<ProviderScriptRegistryApi, 'configureHost'>
}

interface PrepareAfterReadyOptions {
  applyDockIcon?: () => void
}

/**
 * Electron 主进程运行环境配置。
 *
 * 负责 app 路径、日志、平台元数据、Model 宿主注入和 renderer 权限策略；
 * 不创建窗口、不装配业务服务、不处理退出信号。
 */
class ApplicationEnvironment extends IpcEndpoint {
  private readonly environmentLog = Log.tag('MainEnv')

  constructor(private readonly options: ApplicationEnvironmentOptions) {
    super()
  }

  /** app ready 之前：固定 userData 与应用显示名。 */
  public prepareBeforeReady(): void {
    app.setName(this.options.appDisplayName)
    app.setPath('userData', storagePathService.getElectronUserDataDir())
    this.disableProductionDebugEntryPoints()
  }

  /** 生产包拒绝从命令行开启 Chromium/Node 调试；Node inspect 另由 Electron Fuse 硬关闭。 */
  private disableProductionDebugEntryPoints(): void {
    if (is.dev) return

    for (const debugSwitch of [
      'remote-debugging-port',
      'remote-debugging-pipe',
      'remote-allow-origins',
      'inspect',
      'inspect-brk',
    ]) {
      app.commandLine.removeSwitch(debugSwitch)
    }
  }

  /** app ready 之后：日志、元数据、运行时宿主与 renderer 权限。 */
  public prepareAfterReady({ applyDockIcon }: PrepareAfterReadyOptions = {}): void {
    this.configureLogging()
    this.configureApplicationMetadata(applyDockIcon)
    this.configureWebAuthn()
    this.configureModelRuntimeHost()
    this.configureSessionPermissions()
    app.once('will-quit', this.register())
    this.clearDevHttpCache()
  }

  /**
   * dev 专属：启动即清默认 session 的 HTTP 缓存。
   *
   * Vite dev 给 .vite/deps 产物发 max-age=31536000+immutable，而 deps 缓存可能被并行
   * dev 实例/重启以同一 browserHash 重写（?v= 不变 → 缓存永不失效）。被毒化的 importer
   * 会引用已不存在的懒加载 chunk 文件，聊天消息渲染必然抛
   * 「Failed to fetch dynamically imported module」，且普通 reload 与重启 app 都无法自愈。
   * 嵌入式浏览器走独立 partition，不受影响。
   */
  private clearDevHttpCache(): void {
    if (!is.dev) return

    void session.defaultSession.clearCache().catch((error) => {
      this.environmentLog.warn('failed to clear dev http cache', { error })
    })
  }

  private configureLogging(): void {
    const logLevel = is.dev ? 'trace' : 'warn'
    Log.configure({
      appName: this.options.appDisplayName,
      serviceName: 'main',
      environment: is.dev ? 'development' : 'production',
      platform: 'electron-main',
      level: logLevel,
    })
    const logsDir = storagePathService.getLogsDir()
    app.setAppLogsPath(logsDir)
    const mainLogPath = storagePathService.getMainLogPath()
    Log.tryAddTransport(
      createFileLogTransport({
        id: 'electron-file',
        filePath: mainLogPath,
        minLevel: logLevel,
        accepts: (record) => record.kind === 'message',
      })
    )
    this.environmentLog.info('file logging enabled', {
      path: resolveDatedLogFilePath(mainLogPath),
      basePath: mainLogPath,
      level: logLevel,
    })
  }

  private configureApplicationMetadata(applyDockIcon?: () => void): void {
    electronApp.setAppUserModelId('com.velaros.desktop')
    applyDockIcon?.()
    this.environmentLog.info('app ready', {
      version: app.getVersion(),
      platform: currentPlatform.getPlatform(),
    })
  }

  private configureModelRuntimeHost(): void {
    this.options.providerScriptRegistry.configureHost({
      openExternal: (url) => shell.openExternal(url),
      getUserDataPath: () => app.getPath('userData'),
      getAppVersion: () => app.getVersion(),
    })
  }

  private configureWebAuthn(): void {
    const result = configureMacWebAuthn(app)
    if (result.enabled) {
      this.environmentLog.info('macOS WebAuthn platform authenticator enabled')
      return
    }

    if (result.reason === 'configuration-failed') {
      this.environmentLog.warn('failed to configure macOS WebAuthn platform authenticator', {
        error: result.error,
      })
    }
  }

  private configureSessionPermissions(): void {
    const partitions = installSessionPermissions(this.options.sessionPermissions)
    app.once('will-quit', () => this.options.sessionPermissions.dispose())
    this.environmentLog.info('installed session permission policies', { partitions })
  }

  protected registerHandlers(): void {
    // 陈旧模块自愈通道：渲染层撞到失效的懒加载 chunk 时请求硬刷新。必须绕过 HTTP 缓存
    // （reloadIgnoringCache），location.reload() 会再次命中 immutable 缓存里的坏 importer。
    this.handleRaw(IpcChannel.App_ReloadWindowIgnoringCache, (event) => {
      const sender = event.sender
      setImmediate(() => {
        if (!sender.isDestroyed()) sender.reloadIgnoringCache()
      })
    })
  }
}

export { ApplicationEnvironment }
