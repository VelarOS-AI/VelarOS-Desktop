import { SystemNotificationService } from '@mods/system/main/notifications/SystemNotificationService'
import { BrowserWindow, Notification } from 'electron'

import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { getVelarHookTargetWindow } from '../../adapters/windows/WindowIdentity'

function createSystemNotificationService(
  configService: ConfigServiceApi
): SystemNotificationService {
  return new SystemNotificationService(configService, {
    isAppFocused: () =>
      BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()),
    isNotificationSupported: () => Notification.isSupported(),
    getPermissionStatus: () =>
      configService.systemConfig.advancedRuntime.systemNotificationsPermissionStatus,
    focusMainWindow: () => {
      const window = getVelarHookTargetWindow()
      if (!window) return
      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()
    },
    createNotification: ({ title, body, onClick }) => {
      const notification = new Notification({
        title,
        body,
      })
      if (onClick) notification.once('click', onClick)
      return {
        show: () => notification.show(),
      }
    },
  })
}

/** 组装系统通知。 */
export function assembleContextFoundation(configService: ConfigServiceApi) {
  const systemNotificationService = createSystemNotificationService(configService)
  return { systemNotificationService }
}
