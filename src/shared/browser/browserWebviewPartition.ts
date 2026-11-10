/**
 * 浏览器 webview 会话分区的**唯一登记处**（主进程与渲染进程共用）。
 *
 * 分区必须先登记到 `BrowserWebviewPartitions`，主进程启动时按这份清单
 * 逐个安装 fail-closed 权限基线（见 bootstrap/assembly/RendererIntegration.ts）。新增分区只要
 * 写进这个数组，权限基线自动跟着走；不写进来就拿不到分区名，也就挂不上 webview。
 */

/**
 * 浏览器 webview 的共享登录态 partition。
 *
 * 所有浏览器会话共用一个持久 profile；文件产物在 browser-sites 下按站点隔离。
 */
export const SharedBrowserWebviewPartition = 'persist:velaros-browser'

/**
 * 网上查资料（velaros:web）的无头页面用的分区：持久（搜索引擎的同意页、地区设置留着），跟内置浏览器的登录态分开。
 * 它不是 webview 分区，不装浏览器那套交给模型或用户处理的权限流程——权限一律拒绝，由 WebSearchPages 自己装。
 */
export const WebSearchPartition = 'persist:velaros-web'

/** 浏览器空间会挂载的全部会话分区；主进程按此清单逐个安装权限基线。 */
export const BrowserWebviewPartitions: readonly string[] = [SharedBrowserWebviewPartition]
