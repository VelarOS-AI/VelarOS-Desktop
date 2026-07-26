import { Log } from '@velaros-ai/core'
import {
  type ChatProviderId,
  type VelarCloudModelRuntime,
} from '@velaros-ai/model-runtime'
import type { ProviderScriptRegistry } from '@velaros-ai/model-runtime/node'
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
import {
  AirJellyDefaultChatModel,
  AirJellyInjectorRuntime,
} from '../../resources/AirJellyInjectorRuntime'
import { AppResourcePluginInstaller } from '../../resources/AppResourcePluginInstaller'
import { AppResourcePluginService } from '../../resources/AppResourcePluginService'
import { appResourceRuntime } from '../../resources/AppResourceRuntime'
import { CloudAccountTokenStore } from '../../storage/account/CloudAccountTokenStore'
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
 * 云账号快照回调、官方插件身份同步、AirJelly 注入运行时共享一组可变绑定（`officialPluginAccess`
 * / `webAgentBridgeAccess` / `currentCloudAccountSnapshot` 与三个可重赋值同步回调），因此整块耦合
 * 收进同一装配函数。下游只需要惰性只读快照，经返回的 getter 访问同一份局部状态。
 */
export function assembleAccount(deps: {
  configService: ConfigService
  deploymentConfiguration: VelarOSDeploymentConfiguration
  providerScriptRegistry: ProviderScriptRegistry
  velarCloudRuntime: VelarCloudModelRuntime
}) {
  const {
    configService,
    deploymentConfiguration,
    providerScriptRegistry,
    velarCloudRuntime,
  } = deps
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
  const cloudAccountStore = new CloudAccountTokenStore({
    onSecureStorageAccessRejected: (error) => {
      Log.tag('cloud-account').warn('钥匙串访问被拒绝，退出应用并在下次启动时重新申请', error)
      app.quit()
    },
  })
  let officialPluginAccess = false
  let webAgentBridgeAccess = false
  let currentCloudAccountSnapshot: Nullable<CloudAccountSnapshot> = null
  let synchronizeOfficialPluginAccess = async (_allowed: boolean): Promise<void> => undefined
  let announcePluginCatalogChange = (): void => undefined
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
      officialPluginAccess = !!snapshot?.account.official || !!snapshot?.account.administrator
      webAgentBridgeAccess = snapshot?.features.webAgentBridge === true
      void synchronizeOfficialPluginAccess(officialPluginAccess).catch((error) => {
        Log.tag('official-plugins').warn('官方插件身份同步失败', error)
      })
      announcePluginCatalogChange()
    }
  )
  const desktopUpdateService = new DesktopUpdateService(cloudAccountService, autoUpdater, {
    channel: InstalledDesktopUpdateChannel,
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
  })
  velarCloudRuntime.register({
    baseURL: cloudAccountService.getManagedModelBaseUrl(),
    fetch: (input, init) => cloudAccountService.fetchManagedModel(input, init),
  })
  let synchronizeInstalledPlugin = async (_id: string): Promise<void> => undefined
  const appResourcePluginInstaller = new AppResourcePluginInstaller({
    artifactBase: () => cloudAccountService.getPluginArtifactBaseUrl(),
    fetchImpl: (input, init) => cloudAccountService.fetchPluginResource(input, init),
    onPluginInstalled: (id) => synchronizeInstalledPlugin(id),
  })
  // 提为具名依赖:bundle 与 hook gateway 的 plugin_op 适配器共用同一实例。
  const appResourcePluginService = new AppResourcePluginService({
    disabledPlugins: () => appResourceRuntime.disabledPlugins(),
    installState: (id) => appResourcePluginInstaller.installState(id),
    officialPluginAccess: () => officialPluginAccess,
    webAgentBridgeAccess: () => webAgentBridgeAccess,
    // setEnabled 副作用链的三个执行端口（唯一装配点）：renderer IPC 与 hook plugin_op 共用。
    persistPluginEnabled: (id, enabled) => configService.setAppResourcePluginEnabled(id, enabled),
    synchronizePluginRuntime: (id) => appResourcePluginInstaller.synchronizeRuntime(id),
    broadcastCatalogChanged: (catalog) =>
      typedIpc.renderer.broadcast(IpcChannel.System_AppResourcePluginsChanged, catalog),
  })
  const airJellyInjectorRuntime = new AirJellyInjectorRuntime({
    cloud: cloudAccountService,
    config: configService,
    registry: providerScriptRegistry,
    onChanged: () => appResourcePluginInstaller.announceChange(),
  })
  synchronizeOfficialPluginAccess = (allowed) => airJellyInjectorRuntime.setOfficialAccess(allowed)
  synchronizeInstalledPlugin = async (id) => {
    if (id === 'airjelly-injector') {
      await airJellyInjectorRuntime.synchronize()
      const airJellyProvider = 'airjelly' as ChatProviderId
      if (providerScriptRegistry.supportsProvider(airJellyProvider)) {
        configService.selectChatProviderDefault(airJellyProvider, AirJellyDefaultChatModel)
      } else {
        configService.selectChatProviderDefault('velar')
      }
      return
    }
  }
  announcePluginCatalogChange = () => appResourcePluginInstaller.announceChange()
  void airJellyInjectorRuntime.setOfficialAccess(officialPluginAccess).catch((error) => {
    Log.tag('airjelly-injector').warn('官方插件启动同步失败', error)
  })
  return {
    cloudAccountService,
    desktopUpdateService,
    appResourcePluginInstaller,
    appResourcePluginService,
    getOfficialPluginAccess: () => officialPluginAccess,
    getWebAgentBridgeAccess: () => webAgentBridgeAccess,
    getCurrentCloudAccountSnapshot: () => currentCloudAccountSnapshot,
  }
}
