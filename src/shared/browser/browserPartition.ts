/**
 * 内部浏览器会话分区的唯一登记处。
 *
 * 主进程启动时按 `BrowserPartitions` 安装权限基线，再交给浏览器窗口使用。
 */

/**
 * 内部浏览器共享登录态的持久分区。
 *
 * 所有浏览器会话共用一个持久 profile；文件产物在 browser-sites 下按站点隔离。
 */
export const SharedBrowserPartition = 'persist:velaros-browser'

/**
 * 网上查资料（velaros:web）的无头页面用的分区：持久（搜索引擎的同意页、地区设置留着），跟内置浏览器的登录态分开。
 * 权限一律拒绝，由 WebSearchPages 自己安装，不使用交互浏览器的权限处理流程。
 */
export const WebSearchPartition = 'persist:velaros-web'

/** 交互浏览器使用的全部分区。 */
export const BrowserPartitions: readonly string[] = [SharedBrowserPartition]
