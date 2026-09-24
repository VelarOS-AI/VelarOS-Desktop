import { SharedBrowserWebviewPartition } from '@shared/browser/browserWebviewPartition'

/**
 * 浏览器 webview 的分区解析入口。
 *
 * 分区名统一由 `shared/browserWebviewPartition` 登记：主进程按同一份清单给每个分区
 * 安装 fail-closed 权限基线，渲染层不再自持字面量，杜绝「新建分区没人配策略」。
 */
export function createChatSessionWebviewPartition(_sessionId: string): string {
  return SharedBrowserWebviewPartition
}
