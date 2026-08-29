/**
 * 浏览器 webview 会话分区的**唯一登记处**（主进程与渲染进程共用）。
 *
 * 分区必须先登记到 `BrowserWebviewPartitions`，主进程启动时按这份清单
 * 逐个安装 fail-closed 权限基线（见 WebviewPartitionPermissionPolicy）。新增分区只要
 * 写进这个数组，权限基线自动跟着走；不写进来就拿不到分区名，也就挂不上 webview。
 */

/**
 * 浏览器 webview 的共享登录态 partition。
 *
 * 登录态全局化：所有会话共用一个持久 profile；文件产物仍按「会话 + 站点」
 * 隔离在成员目录 browser/ 分区。
 */
export const SharedBrowserWebviewPartition = 'persist:velaros-browser'

/** 浏览器空间会挂载的全部会话分区；主进程按此清单逐个安装权限基线。 */
export const BrowserWebviewPartitions: readonly string[] = [SharedBrowserWebviewPartition]
