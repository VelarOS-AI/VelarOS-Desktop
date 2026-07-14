import { electronApp, is } from '@electron-toolkit/utils'
import { app, session, shell } from 'electron'

import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { IpcChannel } from '@velaros/ipc'
import { providerScriptRegistry } from '@velaros/model-runtime'

import { typedIpc } from '../ipc/TypedIpc'
import {
  handleLanguageGrammarProtocol,
  registerLanguageGrammarScheme,
} from '../resources/languageGrammarProtocol'
import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../security/RendererIpcAdmission'
import { defaultRendererPermissionRequestGateway } from '../security/RendererPermissionRequestGateway'
import { cleanupLegacyBrowserPartitions } from '../storage/core/BrowserPartitionMaintenance'
import { storagePathService } from '../storage/core/PathService'

import { backendLogNotificationTransport, mainFileLog } from './FileLog'

interface MainProcessEnvironmentOptions {
  appDisplayName: string
}

interface PrepareAfterReadyOptions {
  applyDockIcon?: () => void
}

/**
 * Electron 主进程运行环境配置。
 *
 * 负责 app 路径、日志、平台元数据、model-runtime 宿主注入和 renderer 权限策略；
 * 不创建窗口、不装配业务服务、不处理退出信号。
 */
class MainProcessEnvironment {
  private readonly log = Log.tag('MainEnv')

  constructor(private readonly options: MainProcessEnvironmentOptions) {}

  /** app ready 之前：固定 userData 与应用显示名，注册语法产物特权 scheme。 */
  public prepareBeforeReady(): void {
    app.setName(this.options.appDisplayName)
    app.setPath('userData', storagePathService.getElectronUserDataDir())
    this.disableProductionDebugEntryPoints()
    registerLanguageGrammarScheme()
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
    this.configureModelRuntimeHost()
    this.configureRendererPermissions()
    this.registerAppIpcHandlers()
    handleLanguageGrammarProtocol()
    this.cleanupLegacyBrowserPartitions()
  }

  /** 登录态已全局化：启动时 GC 旧的按会话浏览器 partition（必须在 webview 挂载前）。 */
  private cleanupLegacyBrowserPartitions(): void {
    try {
      const cleanedCount = cleanupLegacyBrowserPartitions(app.getPath('userData'))
      if (cleanedCount > 0) {
        this.log.info('cleaned legacy per-session browser partitions', { count: cleanedCount })
      }
    } catch (error) {
      this.log.warn('legacy browser partition cleanup failed', { error })
    }
  }

  private configureLogging(): void {
    const logLevel = mainFileLog.resolveMainLogLevel(is.dev)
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
      mainFileLog.createTransport({
        filePath: mainLogPath,
        minLevel: logLevel,
        accepts: (record) => record.kind === 'message',
      })
    )
    if (is.dev) {
      Log.tryAddTransport(backendLogNotificationTransport.createTransport())
    }
    this.log.info('file logging enabled', {
      path: mainFileLog.resolveDatedFilePath(mainLogPath),
      basePath: mainLogPath,
      level: logLevel,
    })
  }

  private configureApplicationMetadata(applyDockIcon?: () => void): void {
    electronApp.setAppUserModelId('com.velaros.desktop')
    applyDockIcon?.()
    this.log.info('app ready', {
      version: app.getVersion(),
      platform: platformCompatibility.getPlatform(),
    })
  }

  private configureModelRuntimeHost(): void {
    providerScriptRegistry.configureHost({
      openExternal: (url) => shell.openExternal(url),
      getUserDataPath: () => app.getPath('userData'),
      getAppVersion: () => app.getVersion(),
    })
  }

  private configureRendererPermissions(): void {
    const trustedOrigins = resolveTrustedRendererIpcOrigins()
    defaultRendererPermissionRequestGateway.install(session.defaultSession)
    session.defaultSession.setPermissionCheckHandler(
      (webContents, permission, requestingOrigin, details) =>
        shouldAdmitRendererIpcPermission(
          {
            permission,
            requestingUrl: requestingOrigin || null,
            embeddingOrigin: readPermissionDetailString(details, 'embeddingOrigin'),
            url: readWebContentsUrl(webContents),
          },
          { trustedOrigins }
        )
    )
    defaultRendererPermissionRequestGateway.setRendererIpcPermissionRequestHandler(
      (webContents, permission, callback, details) => {
        callback(
          shouldAdmitRendererIpcPermission(
            {
              permission,
              requestingUrl: readPermissionDetailString(details, 'requestingUrl'),
              embeddingOrigin: readPermissionDetailString(details, 'embeddingOrigin'),
              url: readWebContentsUrl(webContents),
            },
            { trustedOrigins }
          )
        )
      }
    )
  }

  private registerAppIpcHandlers(): void {
    typedIpc.main.handle(IpcChannel.App_GetVersion, () => app.getVersion())
  }
}

function readWebContentsUrl(webContents: LooseOptional<Electron.WebContents>): Nullable<string> {
  if (!webContents || webContents.isDestroyed()) return null
  return webContents.getURL() || null
}

function readPermissionDetailString(details: unknown, key: string): Nullable<string> {
  if (!isObject(details)) return null
  const value = (details as Record<string, unknown>)[key]
  return isNonBlankString(value) ? value : null
}

export { MainProcessEnvironment }
