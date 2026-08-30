export type DesktopHostPlatform = 'darwin' | 'win32' | 'linux' | 'other'

/**
 * Renderer 只需要知道窗口外壳所属的平台族，不暴露完整 Node 运行时信息。
 */
export function normalizeDesktopHostPlatform(platform: string): DesktopHostPlatform {
  switch (platform) {
    case 'darwin':
    case 'win32':
    case 'linux':
      return platform
    default:
      return 'other'
  }
}
