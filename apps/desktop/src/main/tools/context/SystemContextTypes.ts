import type {
  SystemNotificationRequest,
  SystemNotificationResult,
} from '@velaros-ai/core/types'
import type { SystemToolSystemApi } from '@velaros-ai/system-tools'

/**
 * 工具访问系统层能力的 API。
 *
 * 共享契约的权威定义在 @velaros-ai/system-tools(SystemToolSystemApi,曾双份维护并漂移过
 * sendNotification/terminateBackgroundTask 签名——不要在本文件重新定义成员)。
 * 这里只 extends 补 Electron 宿主专属能力。
 */
export interface ToolSystemApi extends SystemToolSystemApi {
  /** 通过系统通知中心向用户发送 OS 级短提醒(Electron 宿主专属)。 */
  sendNotification: (request: SystemNotificationRequest) => SystemNotificationResult
}
