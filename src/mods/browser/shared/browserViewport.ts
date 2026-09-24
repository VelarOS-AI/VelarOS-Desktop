import type { BrowserViewportOptions } from '@velaros-ai/velaros/browser/contracts'

/**
 * Desktop 在 Platform 正式 viewport contract 上携带设备模拟语义。
 *
 * `mobile` 是可选字段，缺省与 `false` 都表示桌面设备；保留可选形态是为了兼容
 * 已持久化的旧 viewport，并允许新版 Platform contract 无缝接管这层类型。
 */
export type BrowserViewportWithDeviceMode = BrowserViewportOptions & {
  mobile?: boolean
}

export function readBrowserViewportMobile(
  viewport: BrowserViewportOptions | null | undefined
): boolean | undefined {
  return (viewport as BrowserViewportWithDeviceMode | null | undefined)?.mobile
}

export function areBrowserViewportsEqual(
  left: BrowserViewportOptions | null | undefined,
  right: BrowserViewportOptions | null | undefined
): boolean {
  return (
    !!left &&
    !!right &&
    left.width === right.width &&
    left.height === right.height &&
    Boolean(readBrowserViewportMobile(left)) === Boolean(readBrowserViewportMobile(right))
  )
}
