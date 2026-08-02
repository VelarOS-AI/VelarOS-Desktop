import type { SystemToolSystemApi } from '@velaros-ai/system'

import type { SystemNotificationRequest, SystemNotificationResult } from '@velaros/ipc'

/**
 * 工具访问系统层能力的 API。
 *
 * 共享契约的权威定义在 @velaros-ai/system 的窄 SystemToolSystemApi。
 * 这里只扩展 Electron 宿主独有的通知能力。
 */
export interface ToolSystemApi extends SystemToolSystemApi {
  /** 通过系统通知中心向用户发送 OS 级短提醒(Electron 宿主专属)。 */
  sendNotification: (request: SystemNotificationRequest) => SystemNotificationResult
}
