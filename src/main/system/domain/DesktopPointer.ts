export type DesktopPointerBackend = 'native-macos' | 'native-windows' | 'library' | 'none'

export type DesktopPointerButton = 'left' | 'middle' | 'right'

export interface DesktopPointerPoint {
  x: number
  y: number
}

export interface DesktopPointerAction {
  points: DesktopPointerPoint[]
  button?: DesktopPointerButton
  clickCount?: number
}

export interface DesktopPointerDriverStatus {
  available: boolean
  backend: DesktopPointerBackend
  reason?: string
}

export interface DesktopPointerActionResult {
  ok: boolean
  reason?: string
}

/**
 * 系统级桌面指针驱动接口。
 *
 * 浏览器自动化不使用这个接口；它只作为后续控制其它桌面应用的适配层插槽。
 */
export interface DesktopPointerDriver {
  getStatus: () => DesktopPointerDriverStatus
  perform: (
    action: DesktopPointerAction,
    abortSignal?: AbortSignal
  ) => Promise<DesktopPointerActionResult>
}

class UnsupportedDesktopPointerDriver implements DesktopPointerDriver {
  public getStatus(): DesktopPointerDriverStatus {
    return {
      available: false,
      backend: 'none',
      reason: 'desktop pointer automation driver is not configured',
    }
  }

  public async perform(): Promise<DesktopPointerActionResult> {
    return {
      ok: false,
      reason: 'desktop pointer automation driver is not configured',
    }
  }
}

export { UnsupportedDesktopPointerDriver }
