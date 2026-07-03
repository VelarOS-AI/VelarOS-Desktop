/**
 * 浏览器 webview 的共享登录态 partition。
 *
 * 登录态全局化：所有会话共用一个持久 profile（像真实浏览器的默认 profile），
 * 登录一次全会话可用；文件产物仍按「会话 + 站点」隔离在成员目录 browser/ 分区。
 * 旧的按会话 partition（persist:velaros-chat-session-<id>）已废弃，
 * 遗留数据由主进程启动时 GC（cleanupLegacyBrowserPartitions）。
 */
export const SharedBrowserWebviewPartition = 'persist:velaros-browser'

export function createChatSessionWebviewPartition(_sessionId: string): string {
  return SharedBrowserWebviewPartition
}
