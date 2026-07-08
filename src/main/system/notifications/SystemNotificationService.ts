import { isFalse } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type {
  SystemConfig,
  SystemNotificationPermissionStatus,
  SystemNotificationRequest,
  SystemNotificationResult,
  SystemNotificationSuppressedReason,
  SystemNotificationUrgency,
} from '@velaros/core/types'

const MaxNotificationTitleLength = 120
const MaxNotificationBodyLength = 500
const log = Log.tag('SystemNotificationService')

interface SystemNotificationConfigReader {
  readonly systemConfig: Pick<SystemConfig, 'advancedRuntime'>
}

interface CreateSystemNotificationInput {
  title: string
  body?: string
  urgency?: SystemNotificationUrgency
  onClick?: () => void
}

interface SystemNotificationHandle {
  show: () => void
}

interface SystemNotificationDependencies {
  isAppFocused: () => boolean
  isNotificationSupported: () => boolean
  getPermissionStatus?: () => SystemNotificationPermissionStatus
  createNotification: (input: CreateSystemNotificationInput) => SystemNotificationHandle
  focusMainWindow: () => void
}

class SystemNotificationService {
  constructor(
    private readonly configReader: SystemNotificationConfigReader,
    private readonly dependencies: SystemNotificationDependencies
  ) {}

  public send(request: SystemNotificationRequest): SystemNotificationResult {
    const normalized = this.normalizeRequest(request)
    if (!normalized) {
      return this.suppressed('invalid-request', '通知标题不能为空。')
    }

    if (!this.dependencies.isNotificationSupported()) {
      return this.suppressed('unsupported', '当前运行环境不支持 OS 通知。')
    }

    if ((this.dependencies.getPermissionStatus?.() ?? 'unknown') !== 'granted') {
      return this.suppressed('permission-denied', '系统通知权限未授权。')
    }

    if (!this.configReader.systemConfig.advancedRuntime.systemNotificationsEnabled) {
      return this.suppressed('disabled', '系统通知已关闭。')
    }

    if (this.dependencies.isAppFocused()) {
      return this.suppressed('app-focused', 'VelarOS 当前在前台，已跳过 OS 通知。')
    }

    try {
      const notification = this.dependencies.createNotification({
        ...normalized,
        onClick:
          isFalse(request.focusMainWindowOnClick)
            ? undefined
            : () => this.dependencies.focusMainWindow(),
      })
      notification.show()
      return {
        sent: true,
        suppressedReason: null,
        message: '系统通知已发送。',
      }
    } catch (error) {
      log.warn('system notification send failed', { error: AppError.getMessage(error) })
      return this.suppressed('send-failed', '系统通知发送失败。')
    }
  }

  private normalizeRequest(
    request: SystemNotificationRequest
  ): Nullable<CreateSystemNotificationInput> {
    const title = request.title.trim()
    if (title.isBlank) return null

    const body = request.body?.trim()

    return {
      title: truncateText(title, MaxNotificationTitleLength),
      body: body ? truncateText(body, MaxNotificationBodyLength) : undefined,
      urgency: request.urgency ?? 'normal',
    }
  }

  private suppressed(
    suppressedReason: SystemNotificationSuppressedReason,
    message: string
  ): SystemNotificationResult {
    return {
      sent: false,
      suppressedReason,
      message,
    }
  }
}

function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value
}

export { SystemNotificationService }
export type {
  CreateSystemNotificationInput,
  SystemNotificationConfigReader,
  SystemNotificationDependencies,
  SystemNotificationHandle,
}
