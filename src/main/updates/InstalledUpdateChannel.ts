import EmbeddedDesktopUpdateChannel from './EmbeddedUpdateChannel'
import { resolveDesktopUpdateChannel } from './UpdateChannel'

/**
 * 更新通道由 electron-vite 的主进程虚拟模块写入安装包；运行时环境和用户配置都不能覆盖。
 * 未经过发布脚本的本地开发/普通构建固定使用 stable。
 */
export const InstalledDesktopUpdateChannel = resolveDesktopUpdateChannel(
  EmbeddedDesktopUpdateChannel
)
