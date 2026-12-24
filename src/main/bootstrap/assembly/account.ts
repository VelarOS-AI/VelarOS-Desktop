import { IpcChannel } from '@velaros/ipc'
import { app, powerMonitor, shell } from 'electron'

import {
  CloudRoutingManifestStore,
  createCloudEndpointResolver,
  cloudRoutingManifestUrls,
  CloudRoutingPublicKeySpki,
  CloudRoutingMinimumRevision,
} from '@velaros-ai/host-runtime/CloudRouting'
import { resolveVelarOSWebsiteMarket } from '@velaros-ai/host-runtime/OfficialWebsite'
import { readMachineIdentifier } from '@velaros-ai/host-runtime/SharedAccountStore'
import { Log, toNullable } from '@velaros-ai/velaros/core'
import { velarosSharedResources } from '@velaros-ai/velaros/core/platform/shared-resources'
import { type VelarCloudModelRuntimeApi } from '@velaros-ai/velaros/model'

import { listAppWindows } from '../../adapters/windows/WindowIdentity'
import { typedIpc } from '../../adapters/ipc/IpcTransport'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { CloudAccountService } from '../../application/services/CloudAccountService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { CloudAccountLocalStore } from '../../application/state/CloudAccountLocalStore'
import { SharedCloudAccountStore } from '../../application/state/SharedCloudAccountStore'
import { prepareFeedbackSubmission } from '../../domain/rules/FeedbackEvidence'
import { type CloudDeployment } from '../../domain/types/AccountTypes'
import { describeThisDevice } from '../../infrastructure/native/AccountDevice'
import {
  fetchCloudArtifact,
  fetchThroughSystemProxy,
} from '../../infrastructure/native/SystemHttpTransport'

import { assembleProductAnalyticsConsent, productAnalyticsMetrics } from './RendererIntegration'
import { appLocalSecureStorage, httpClient, storagePathService } from './SharedResources'

/** 账号 + 云端装配。 */
export function assembleAccount(deps: {
  configService: ConfigServiceApi
  deploymentConfiguration: CloudDeployment
  velarCloudRuntime: VelarCloudModelRuntimeApi
}) {
  const { configService, deploymentConfiguration, velarCloudRuntime } = deps
  const cloudMarket = resolveVelarOSWebsiteMarket({
    configuredMarket: deploymentConfiguration.market,
    locale: app.getLocale(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  const cloudEndpointResolver = createCloudEndpointResolver({
    fetchImpl: fetchThroughSystemProxy,
    market: cloudMarket,
    embeddedBaseUrl: deploymentConfiguration.cloudBaseUrl,
    // 显式环境变量只用于本地/预发覆盖；生产默认走签名路由清单。
    overrideBaseUrl: deploymentConfiguration.overrideBaseUrl,
    manifestUrls: cloudRoutingManifestUrls(cloudMarket),
    routingPublicKeySpki: CloudRoutingPublicKeySpki,
    minimumRevision: CloudRoutingMinimumRevision,
    manifestStore: new CloudRoutingManifestStore(
      storagePathService.getDesktopRoutingManifestPath(cloudMarket)
    ),
  })
  const localCloudAccountStore = new CloudAccountLocalStore({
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
  })
  let officialMemberAccess = false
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
    fetch: fetchThroughSystemProxy,
    fetchArtifact: fetchCloudArtifact,
    sessionAccess,
    isActivelyUsed: () =>
      listAppWindows().some((window) => window.isFocused()) &&
      powerMonitor.getSystemIdleTime() < 5 * 60,
    onAccountSnapshot: (snapshot) => {
      productAnalyticsMetrics.setRuntimeIdentity(toNullable(snapshot?.account.id))
      officialMemberAccess =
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
    hasOfficialMemberAccess: () => officialMemberAccess,
  }
}
