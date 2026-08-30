import type { DesktopHostPlatform } from '@shared/DesktopHostPlatform'

type ManagedWindowFrameOptions = Pick<
  Electron.BrowserWindowConstructorOptions,
  'autoHideMenuBar' | 'titleBarStyle'
>

/**
 * macOS 的交通灯需要 hiddenInset；Windows/Linux 应保留各自的原生标题栏与
 * 最小化/最大化/关闭按钮，同时自动隐藏 Electron 默认菜单栏，避免顶部出现双层导航。
 * Alt 仍可临时唤出原生菜单。未识别的平台也走保守的原生边框策略。
 */
export function resolveManagedWindowFrameOptions(
  platform: DesktopHostPlatform
): ManagedWindowFrameOptions {
  return platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : { autoHideMenuBar: true }
}
