import { BrowserWebviewPartitions } from '@mods/browser/shared/browserWebviewPartition'
import type electron from 'electron'

import { defaultRendererPermissionRequestGateway } from './RendererPermissionRequestGateway'

type PermissionRequestHandler = NonNullable<
  Parameters<electron.Session['setPermissionRequestHandler']>[0]
>
type PermissionCheckHandler = NonNullable<
  Parameters<electron.Session['setPermissionCheckHandler']>[0]
>
type DevicePermissionHandler = NonNullable<
  Parameters<electron.Session['setDevicePermissionHandler']>[0]
>

/** 一个 webview 分区的会话；只暴露安装权限基线需要的三个入口，便于单测替身。 */
interface WebviewPartitionPermissionSink {
  setPermissionRequestHandler(handler: PermissionRequestHandler): void
  setPermissionCheckHandler(handler: PermissionCheckHandler): void
  setDevicePermissionHandler(handler: DevicePermissionHandler): void
}

/**
 * webview 分区的同步权限检查白名单。
 *
 * 只放行「不涉及设备、位置、剪贴板读取」的纯交互权限；摄像头 / 麦克风 / 地理位置 /
 * 通知 / 剪贴板读 等一律拒绝。敏感权限的真正决策点是权限**请求**处理器（浏览器运行时
 * 会把它转成用户可见的逐次确认），这里的作用是不让 Chromium 默认策略在请求处理器之外
 * 悄悄放行。
 */
const WebviewPermissionCheckAllowList: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write',
  'fullscreen',
  'pointerLock',
])

/**
 * 给一个 webview 分区装齐 fail-closed 权限基线。
 *
 * - 权限请求：挂到 renderer 权限网关上。浏览器运行时 attach 会话后会接管为「交给用户确认」；
 *   在那之前（以及运行时注销之后）网关回落到可信来源白名单，对任意网站一律拒绝。
 * - 权限检查：默认全拒，只放行白名单里的纯交互权限。
 * - 设备权限：USB / HID / 串口一律拒绝——浏览器空间没有任何需要它们的功能。
 */
function installWebviewPartitionPermissionPolicy(sink: WebviewPartitionPermissionSink): void {
  defaultRendererPermissionRequestGateway.install(sink)
  sink.setPermissionCheckHandler((_webContents, permission) =>
    WebviewPermissionCheckAllowList.has(permission)
  )
  sink.setDevicePermissionHandler(() => false)
}

/**
 * 按登记清单给**每一个**浏览器 webview 分区装权限基线。
 *
 * 这是「分区创建」与「安全策略」之间的契约点：分区名只能从
 * `BrowserWebviewPartitions` 拿，而这里遍历的正是同一份清单，
 * 因此不存在「新建了分区却忘了配策略」的路径。
 *
 * @returns 实际配置过的分区名，供不变量测试断言覆盖度。
 */
export function installBrowserWebviewPartitionPermissionPolicies(
  resolvePartitionSession: (partition: string) => WebviewPartitionPermissionSink
): readonly string[] {
  const configuredPartitions: string[] = []
  for (const partition of BrowserWebviewPartitions) {
    installWebviewPartitionPermissionPolicy(resolvePartitionSession(partition))
    configuredPartitions.push(partition)
  }
  return configuredPartitions
}

export type { WebviewPartitionPermissionSink }
