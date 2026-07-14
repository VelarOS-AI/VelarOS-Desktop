import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * GC 旧的按会话浏览器 partition（persist:velaros-chat-session-*）。
 *
 * 登录态已全局化为单一 persist:velaros-browser profile；遗留的按会话 partition
 * 目录（含已删除会话的 cookie/登录态）既占磁盘也有隐私残留，启动时一次性清理。
 * 必须在任何 webview 挂载 partition 之前执行（app ready 后、创建窗口前）。
 *
 * @returns 实际清理的遗留 partition 目录数。
 */
export function cleanupLegacyBrowserPartitions(electronUserDataDir: string): number {
  const partitionsDir = join(electronUserDataDir, 'Partitions')
  if (!existsSync(partitionsDir)) return 0

  const legacyEntries = readdirSync(partitionsDir, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && entry.name.startsWith('velaros-chat-session-')
  )
  for (const entry of legacyEntries) {
    rmSync(join(partitionsDir, entry.name), { recursive: true, force: true })
  }
  return legacyEntries.length
}
