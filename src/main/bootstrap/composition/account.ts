import { Log } from '@velaros-ai/core'
import { type VelarCloudModelRuntime } from '@velaros-ai/model'
import { app, BrowserWindow, powerMonitor, shell } from 'electron'
import { autoUpdater } from 'electron-updater'

import type { CloudAccountSnapshot } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { CloudAccountService } from '../../account/CloudAccountService'
import { CloudEndpointResolver, type CloudMarket } from '../../account/CloudEndpointResolver'
import { cloudSessionAccess } from '../../account/CloudSessionAccess'
import type { ConfigService } from '../../config/Service'
import type { VelarOSDeploymentConfiguration } from '../../EnvSchema'
import { env } from '../../EnvSchema'
import { typedIpc } from '../../ipc/TypedIpc'
import { AppResourcePluginInstaller } from '../../resources/AppResourcePluginInstaller'
import { AppResourcePluginService } from '../../resources/AppResourcePluginService'
import { appResourceRuntime } from '../../resources/AppResourceRuntime'
import { CloudAccountTokenStore } from '../../storage/account/CloudAccountTokenStore'
import { SharedCloudAccountStore } from '../../storage/account/SharedCloudAccountStore'
import { DesktopRoutingManifestStore } from '../../storage/account/DesktopRoutingManifestStore'
import { httpClient } from '../../storage/core/HttpClient'
import { DesktopUpdateService } from '../../updates/DesktopUpdateService'
import { InstalledDesktopUpdateChannel } from '../../updates/InstalledUpdateChannel'

function resolveCloudMarket(): CloudMarket {
  if (env.VELAROS_MARKET !== 'auto') return env.VELAROS_MARKET
  const locale = app.getLocale().toLowerCase()
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return locale === 'zh-cn' || timeZone === 'Asia/Shanghai' ? 'cn' : 'global'
}

/**
 * 账号 + 云端 + 托管资源插件装配。
 *
 * 账号域同时提供应用资源插件的下载与启停目录。
 */
export function assembleAccount(deps: {
  configService: ConfigService
  deploymentConfiguration: VelarOSDeploymentConfiguration
  velarCloudRuntime: VelarCloudModelRuntime
}) {
  const { configService, deploymentConfiguration, velarCloudRuntime } = deps
  const cloudMarket = resolveCloudMarket()
  const cloudRoutingManifestUrls =
    cloudMarket === 'cn'
      ? [
          'https://8.152.209.233/velaros-desktop-routing.cn.json',
          'https://global.velaros.cn/velaros-desktop-routing.cn.json',
        ]
      : [
          'https://global.velaros.cn/velaros-desktop-routing.global.json',
          'https://8.152.209.233/velaros-desktop-routing.global.json',
        ]
  const cloudEndpointResolver = new CloudEndpointResolver({
    market: cloudMarket,
    embeddedBaseUrl: deploymentConfiguration.cloudBaseUrl,
    // 显式环境变量只用于本地/预发覆盖；生产默认走签名路由清单。
    overrideBaseUrl: process.env.VELAROS_CLOUD_URL,
    manifestUrls: cloudRoutingManifestUrls,
    routingPublicKeySpki: 'MCowBQYDK2VwAyEAvv9nJ//GTP8YW+E5A35KZ9RMN1fJigmja7wcCc3gUks=',
    minimumRevision: 2,
    manifestStore: new DesktopRoutingManifestStore(cloudMarket),
  })
  const localCloudAccountStore = new CloudAccountTokenStore({
    onCredentialStorageUnavailable: (error) => {
      Log.tag('cloud-account').warn('本地凭据存储不可用，退出应用', error)
      app.quit()
    },
  })
  const cloudAccountStore = new SharedCloudAccountStore(localCloudAccountStore)
  let officialPluginAccess = false
  let currentCloudAccountSnapshot: Nullable<CloudAccountSnapshot> = null
  const cloudAccountService = new CloudAccountService(
    cloudEndpointResolver,
    deploymentConfiguration.websiteOrigin,
    httpClient,
    cloudAccountStore,
    (url) => shell.openExternal(url),
    fetch,
    () => undefined,
    cloudSessionAccess,
    () =>
      BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()) &&
      powerMonitor.getSystemIdleTime() < 5 * 60,
    (snapshot) => {
      currentCloudAccountSnapshot = snapshot
      officialPluginAccess =
        snapshot?.account.membershipLevel === 'ultra' || !!snapshot?.account.administrator
      if (snapshot) typedIpc.renderer.broadcast(IpcChannel.Account_SnapshotChanged, snapshot)
    },
    {
      appVersion: app.getVersion(),
      platform:
        process.platform === 'darwin' ||
        process.platform === 'win32' ||
        process.platform === 'linux'
          ? process.platform
          : 'other',
      arch: process.arch,
    },
    () => configService.systemConfig.advancedRuntime.productAnalyticsEnabled,
    () => {
      const analytics = configService.systemConfig.advancedRuntime
      return (
        analytics.productAnalyticsEnabled &&
        analytics.productAnalyticsNoticeResolved &&
        analytics.productAnalyticsConsentDecision === 'allowed' &&
        analytics.productAnalyticsConsentReceiptRecorded
      )
    },
    () => {
      const system = configService.systemConfig
      const analytics = system.advancedRuntime
      if (
        !analytics.productAnalyticsEnabled ||
        analytics.productAnalyticsNoticeResolved ||
        analytics.productAnalyticsNoticeRequired
      )
        return
      configService.systemConfig = {
        ...system,
        advancedRuntime: {
          ...analytics,
          productAnalyticsNoticeRequired: true,
        },
      }
      typedIpc.renderer.broadcast(IpcChannel.Config_ChangedExternally, { key: 'system' })
    }
  )
  let consentReceiptInFlight: Promise<void> | null = null
  const synchronizeConsentReceipt = (): Promise<void> => {
    const analytics = configService.systemConfig.advancedRuntime
    if (
      !analytics.productAnalyticsNoticeResolved ||
      analytics.productAnalyticsConsentDecision === 'unresolved' ||
      analytics.productAnalyticsConsentReceiptRecorded
    )
      return Promise.resolve()
    if (consentReceiptInFlight) return consentReceiptInFlight
    const decision = analytics.productAnalyticsConsentDecision
    consentReceiptInFlight = cloudAccountService
      .recordProductAnalyticsConsent(decision)
      .then(async () => {
        const current = configService.systemConfig
        if (
          current.advancedRuntime.productAnalyticsConsentReceiptRecorded ||
          current.advancedRuntime.productAnalyticsConsentDecision !== decision
        )
          return
        configService.systemConfig = {
          ...current,
          advancedRuntime: {
            ...current.advancedRuntime,
            productAnalyticsConsentReceiptRecorded: true,
          },
        }
        typedIpc.renderer.broadcast(IpcChannel.Config_ChangedExternally, { key: 'system' })
        if (current.advancedRuntime.productAnalyticsConsentDecision === 'allowed') {
          await cloudAccountService.flushProductAnalytics()
        }
      })
      .catch((error) => {
        Log.tag('product-analytics').warn(`产品改进选择暂未同步：${String(error)}`)
      })
      .finally(() => {
        consentReceiptInFlight = null
        const current = configService.systemConfig.advancedRuntime
        if (
          current.productAnalyticsNoticeResolved &&
          current.productAnalyticsConsentDecision !== 'unresolved' &&
          current.productAnalyticsConsentDecision !== decision &&
          !current.productAnalyticsConsentReceiptRecorded
        )
          void synchronizeConsentReceipt()
      })
    return consentReceiptInFlight
  }
  configService.onSystemConfigChanged((_previous, next) => {
    const analytics = next.advancedRuntime
    if (
      analytics.productAnalyticsNoticeResolved &&
      analytics.productAnalyticsConsentDecision !== 'unresolved' &&
      !analytics.productAnalyticsConsentReceiptRecorded
    )
      void synchronizeConsentReceipt()
  })
  void synchronizeConsentReceipt()
  const consentReceiptRetryTimer = setInterval(() => void synchronizeConsentReceipt(), 10 * 60_000)
  consentReceiptRetryTimer.unref?.()
  app.once('will-quit', () => clearInterval(consentReceiptRetryTimer))
  const desktopUpdateService = new DesktopUpdateService(cloudAccountService, autoUpdater, {
    channel: InstalledDesktopUpdateChannel,
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
  })
  velarCloudRuntime.registerProvider('velar', {
    baseURL: cloudAccountService.getManagedModelBaseUrl(),
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      cloudAccountService.fetchManagedModel(input, init),
  })
  velarCloudRuntime.registerProvider('velar-dev', {
    baseURL: cloudAccountService.getManagedModelBaseUrl('velar-dev'),
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      cloudAccountService.fetchManagedModelForProvider('velar-dev', input, init),
  })
  const appResourcePluginInstaller = new AppResourcePluginInstaller({
    artifactBase: () => cloudAccountService.getPluginArtifactBaseUrl(),
    fetchImpl: (input, init) => cloudAccountService.fetchPluginResource(input, init),
  })
  // 提为具名依赖:bundle 与 hook gateway 的 plugin_op 适配器共用同一实例。
  const appResourcePluginService = new AppResourcePluginService({
    disabledPlugins: () => appResourceRuntime.disabledPlugins(),
    installState: (id) => appResourcePluginInstaller.installState(id),
    // setEnabled 副作用链的三个执行端口（唯一装配点）：renderer IPC 与 hook plugin_op 共用。
    persistPluginEnabled: (id, enabled) => configService.setAppResourcePluginEnabled(id, enabled),
    synchronizePluginRuntime: (id) => appResourcePluginInstaller.synchronizeRuntime(id),
    broadcastCatalogChanged: (catalog) =>
      typedIpc.renderer.broadcast(IpcChannel.System_AppResourcePluginsChanged, catalog),
  })
  return {
    cloudAccountService,
    desktopUpdateService,
    appResourcePluginInstaller,
    appResourcePluginService,
    getOfficialPluginAccess: () => officialPluginAccess,
    getCurrentCloudAccountSnapshot: () => currentCloudAccountSnapshot,
  }
}
