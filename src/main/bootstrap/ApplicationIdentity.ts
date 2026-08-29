import type { DesktopUpdateChannel } from '@velaros/ipc'
import type { ExternalAgentBridgeAppEdition } from '@velaros/ipc'

const PackagedAppDisplayName = 'VelarOS Desktop'
const DevelopmentAppDisplayName = 'VelarOS Desktop Dev'

type ApplicationIconVariant = 'production' | 'development'

/** 开发版使用独立显示名，便于与正式安装包并行运行时明确区分窗口与进程。 */
export function resolveAppDisplayName(isPackaged: boolean): string {
  return isPackaged ? PackagedAppDisplayName : DevelopmentAppDisplayName
}

/** 未打包开发进程使用带 DEV 标记的图标；正式安装包始终保留纯品牌图标。 */
export function resolveApplicationIconVariant(isPackaged: boolean): ApplicationIconVariant {
  return isPackaged ? 'production' : 'development'
}

/** 网页桥需要显示实际构建身份，开发态优先于本地默认的 stable 通道。 */
export function resolveApplicationEdition(
  isPackaged: boolean,
  updateChannel: DesktopUpdateChannel
): ExternalAgentBridgeAppEdition {
  if (!isPackaged) return 'development'
  return updateChannel === 'canary' ? 'preview' : 'stable'
}
