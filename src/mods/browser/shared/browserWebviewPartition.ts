/**
 * 浏览器 webview 会话分区的**唯一登记处**（主进程与渲染进程共用）。
 *
 * 以前分区名只写在 renderer 的 util 里：分区（安全域）由 mod 侧创建，权限策略却住在
 * bootstrap 侧，两边没有契约点——于是「新建了一个安全域」和「给这个安全域配策略」
 * 可以各自独立发生，分区上一个权限处理器都没有也不会有人发现。
 *
 * 现在反过来：分区必须先登记到 `BrowserWebviewPartitions`，主进程启动时按这份清单
 * 逐个安装 fail-closed 权限基线（见 WebviewPartitionPermissionPolicy）。新增分区只要
 * 写进这个数组，权限基线自动跟着走；不写进来就拿不到分区名，也就挂不上 webview。
 */

/**
 * 浏览器 webview 的共享登录态 partition。
 *
 * 登录态全局化：所有会话共用一个持久 profile（像真实浏览器的默认 profile），
 * 登录一次全会话可用；文件产物仍按「会话 + 站点」隔离在成员目录 browser/ 分区。
 * 旧的按会话 partition（persist:velaros-chat-session-<id>）已废弃，
 * 遗留数据由主进程启动时 GC（cleanupLegacyBrowserPartitions）。
 */
export const SharedBrowserWebviewPartition = 'persist:velaros-browser'

/** 浏览器空间会挂载的全部会话分区；主进程按此清单逐个安装权限基线。 */
export const BrowserWebviewPartitions: readonly string[] = [SharedBrowserWebviewPartition]
