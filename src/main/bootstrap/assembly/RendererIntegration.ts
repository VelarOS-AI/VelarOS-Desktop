import { IpcChannel } from '@velaros/ipc'
import { desktopCapturer, Notification, session, shell, systemPreferences } from 'electron'

import { Log } from '@velaros-ai/velaros/core'

import { BrowserWebviewPartitions } from '@shared/browser/browserWebviewPartition'

import { typedIpc } from '../../adapters/ipc/IpcTransport'
import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../../adapters/ipc/rendererPolicy'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import {
  DesktopPermissionService,
  type DesktopPermissionServiceApi,
} from '../../application/services/DesktopPermissionService'
import type { FeatureService } from '../../application/services/FeatureService'
import {
  SessionPermissionService,
  type SessionPermissionServiceApi,
} from '../../application/services/SessionPermissionService'
import {
  ProductAnalyticsConsent,
  type ProductAnalyticsConsentApi,
  type ProductAnalyticsConsentOptions,
} from '../../application/state/ProductAnalyticsConsent'
import { createProductAnalyticsMetrics } from '../../application/state/ProductAnalyticsMetrics'
import { isProductAnalyticsReady } from '../../domain/rules/AnalyticsRules'

/** 聊天采样和账号上报共用一份进程内统计。 */
export const productAnalyticsMetrics = createProductAnalyticsMetrics()

/** 配置写回合并最新快照并通知窗口；同步策略与生命周期由 analytics 服务持有。 */
export function assembleProductAnalyticsConsent(
  config: ConfigServiceApi,
  cloud: Pick<ProductAnalyticsConsentOptions, 'recordConsent' | 'flushAnalytics'>
): ProductAnalyticsConsentApi {
  productAnalyticsMetrics.setEnabled(isProductAnalyticsReady(config.systemConfig.advancedRuntime))
  return new ProductAnalyticsConsent({
    ...cloud,
    readState: () => config.systemConfig.advancedRuntime,
    updateState: (patch) => {
      const current = config.systemConfig
      config.systemConfig = {
        ...current,
        advancedRuntime: { ...current.advancedRuntime, ...patch },
      }
      typedIpc.renderer.broadcast(IpcChannel.Config_ChangedExternally, { key: 'system' })
    },
    subscribe: (listener) =>
      config.onSystemConfigChanged(() => {
        productAnalyticsMetrics.setEnabled(
          isProductAnalyticsReady(config.systemConfig.advancedRuntime)
        )
        listener()
      }),
  })
}

/** 系统权限服务只借用 Electron 原生设施和当前通知配置。 */
export function assemblePermissions(
  config: ConfigServiceApi,
  features: Pick<FeatureService, 'permissions'>
): DesktopPermissionServiceApi {
  return new DesktopPermissionService({
    platform: process.platform,
    capabilities: {
      list: () => [
        { id: 'screen-recording', plugin: 'Computer Use' },
        { id: 'accessibility', plugin: 'Computer Use' },
        ...features.permissions(),
      ],
      status: (id) => {
        if (process.platform !== 'darwin') return 'unknown'
        return id === 'screen-recording'
          ? systemPreferences.getMediaAccessStatus('screen')
          : systemPreferences.isTrustedAccessibilityClient(false)
            ? 'granted'
            : 'denied'
      },
      request: async (id) => {
        if (process.platform !== 'darwin') return
        if (id === 'accessibility') {
          systemPreferences.isTrustedAccessibilityClient(true)
          return
        }
        try {
          // 仅在用户点击授权后触发系统请求，零尺寸缩略图不读取屏幕画面。
          await desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false,
          })
        } catch (error) {
          // 系统拒绝后仍可打开对应设置页；状态由原生查询重新读取。
          Log.tag('DesktopPermissions').warn('屏幕录制权限申请未完成', error)
        }
      },
    },
    isNotificationSupported: () => Notification.isSupported(),
    getNotificationPermissionStatus: () =>
      config.systemConfig.advancedRuntime.systemNotificationsPermissionStatus,
    openExternal: (url) => shell.openExternal(url),
  })
}

/** 可信 renderer 来源由宿主决定；浏览器运行时按 session 借用同一权限服务。 */
export function assembleSessionPermissions(): SessionPermissionServiceApi {
  const trustedOrigins = resolveTrustedRendererIpcOrigins(process.env)
  return new SessionPermissionService({
    admitRendererPermission: (input) => shouldAdmitRendererIpcPermission(input, { trustedOrigins }),
  })
}

/** app ready 后、窗口创建前，给默认会话和登记的 webview 分区装齐权限基线。 */
export function installSessionPermissions(
  permissions: SessionPermissionServiceApi
): readonly string[] {
  permissions.installRendererSession(session.defaultSession)
  for (const partition of BrowserWebviewPartitions) {
    permissions.installBrowserSession(session.fromPartition(partition))
  }
  return BrowserWebviewPartitions
}
