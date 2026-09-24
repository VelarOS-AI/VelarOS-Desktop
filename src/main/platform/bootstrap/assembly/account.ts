import { join } from 'node:path'

import { Log } from '@velaros-ai/core'
import { velarosSharedResources } from '@velaros-ai/core/platform/shared-resources'
import { type VelarCloudModelRuntimeApi } from '@velaros-ai/model'
import { app, BrowserWindow, powerMonitor, shell } from 'electron'

import type { CloudAccountSnapshot } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { CloudAccountService } from '../../application/services/CloudAccountService'
import { CloudAccountTokenStore } from '../../application/state/CloudAccountTokenStore'
import { createCloudEndpointResolver } from '../../application/services/CloudEndpointResolver'
import { CloudRoutingManifestStore } from '../../application/state/CloudRoutingManifestStore'
import { SharedCloudAccountStore } from '../../application/state/SharedCloudAccountStore'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { type CloudMarket, type CloudDeployment } from '../../domain/types/AccountTypes'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { typedIpc } from '../../adapters/ipc'
import { appLocalSecureStorage, storagePathService } from './SharedResources'
import { createFileSecureStorage } from '../../infrastructure/storage/FileSecureStorage'
import { describeThisDevice, readMachineIdentifier } from '../../infrastructure/native/AccountDevice'
import { assembleProductAnalyticsConsent, productAnalyticsMetrics } from './RendererIntegration'
import { prepareFeedbackSubmission } from '../../domain/rules/FeedbackEvidence'
import { httpClient } from './SharedResources'

function resolveCloudMarket(market: CloudDeployment['market']): CloudMarket {
  if (market !== 'auto') return market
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
  configService: ConfigServiceApi
  deploymentConfiguration: CloudDeployment
  velarCloudRuntime: VelarCloudModelRuntimeApi
}) {
  const { configService, deploymentConfiguration, velarCloudRuntime } = deps
  const cloudMarket = resolveCloudMarket(deploymentConfiguration.market)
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
  const cloudEndpointResolver = createCloudEndpointResolver({
    market: cloudMarket,
    embeddedBaseUrl: deploymentConfiguration.cloudBaseUrl,
    // 显式环境变量只用于本地/预发覆盖；生产默认走签名路由清单。
    overrideBaseUrl: deploymentConfiguration.overrideBaseUrl,
    manifestUrls: cloudRoutingManifestUrls,
    routingPublicKeySpki: 'MCowBQYDK2VwAyEAvv9nJ//GTP8YW+E5A35KZ9RMN1fJigmja7wcCc3gUks=',
    minimumRevision: 2,
    manifestStore: new CloudRoutingManifestStore(
      storagePathService.getDesktopRoutingManifestPath(cloudMarket)
    ),
  })
  const localCloudAccountStore = new CloudAccountTokenStore({
    secureStorage: appLocalSecureStorage,
    statePath: storagePathService.getCloudAccountSessionPath(),
    readMachineIdentifier,
    onCredentialStorageUnavailable: (error) => {
      Log.tag('cloud-account').warn('本地凭据存储不可用，退出应用', error)
      app.quit()
    },
  })
  const sharedAccountRoot = velarosSharedResources.accountRoot()
  const cloudAccountStore = new SharedCloudAccountStore(localCloudAccountStore, {
    productId: 'velaros.desktop',
    rootDir: sharedAccountRoot,
    secureStorage: createFileSecureStorage(join(sharedAccountRoot, 'credential-storage.key')),
  })
  let officialPluginAccess = false
  let currentCloudAccountSnapshot: Nullable<CloudAccountSnapshot> = null
  const productAnalyticsConsent = assembleProductAnalyticsConsent(configService, {
    recordConsent: (decision, signal) =>
      cloudAccountService.recordProductAnalyticsConsent(decision, signal),
    flushAnalytics: () => cloudAccountService.flushProductAnalytics(),
  })
  const cloudAccountService = new CloudAccountService({
    endpoint: cloudEndpointResolver,
    websiteOrigin: deploymentConfiguration.websiteOrigin,
    http: httpClient,
    tokens: cloudAccountStore,
    openExternal: (url) => shell.openExternal(url),
    fetch: fetch,
    onFeatureAccess: () => undefined,
    sessionAccess: sessionAccess,
    isActivelyUsed: () =>
      BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()) &&
      powerMonitor.getSystemIdleTime() < 5 * 60,
    onAccountSnapshot: (snapshot) => {
      currentCloudAccountSnapshot = snapshot
      officialPluginAccess =
        snapshot?.account.membershipLevel === 'ultra' || !!snapshot?.account.administrator
      if (snapshot) typedIpc.renderer.broadcast(IpcChannel.Account_SnapshotChanged, snapshot)
    },
    productAnalytics: {
      appVersion: app.getVersion(),
      platform:
        process.platform === 'darwin' ||
        process.platform === 'win32' ||
        process.platform === 'linux'
          ? process.platform
          : 'other',
      arch: process.arch,
    },
    isProductAnalyticsEnabled: () => productAnalyticsConsent.isEnabled(),
    isProductAnalyticsReady: () => productAnalyticsConsent.isReady(),
    onProductAnalyticsNoticeRequired: () => productAnalyticsConsent.requireNotice(),
    readDeviceMetadata: describeThisDevice,
    prepareFeedback: prepareFeedbackSubmission,
    metrics: productAnalyticsMetrics,
  })
  velarCloudRuntime.registerProvider('velaros', {
    baseURL: cloudAccountService.getManagedModelBaseUrl(),
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      cloudAccountService.fetchManagedModel(input, init),
  })
  velarCloudRuntime.registerProvider('velar-dev', {
    baseURL: cloudAccountService.getManagedModelBaseUrl('velar-dev'),
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      cloudAccountService.fetchManagedModelForProvider('velar-dev', input, init),
  })
  return {
    cloudAccountService,
    productAnalyticsConsent,
    getOfficialPluginAccess: () => officialPluginAccess,
    getCurrentCloudAccountSnapshot: () => currentCloudAccountSnapshot,
  }
}
