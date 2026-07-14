export type GlobalMessagePosition = 'top-right' | 'bottom-right'

const DesktopRightOffset = 16
const MobileHorizontalOffset = 12
const TopbarAwareTopOffset = 'calc(var(--velar-topbar-height, 44px) + 8px)'

export interface GlobalMessageToasterLayout {
  position: GlobalMessagePosition
  offset: {
    top?: string
    right: number
    bottom?: number
  }
  mobileOffset: {
    top?: string
    right: number
    bottom?: number
    left: number
  }
}

export function resolveGlobalMessageToasterLayout(
  position: GlobalMessagePosition
): GlobalMessageToasterLayout {
  if (position === 'bottom-right')
    return {
      position,
      offset: {
        right: DesktopRightOffset,
        bottom: DesktopRightOffset,
      },
      mobileOffset: {
        right: MobileHorizontalOffset,
        bottom: MobileHorizontalOffset,
        left: MobileHorizontalOffset,
      },
    }

  return {
    position,
    offset: {
      top: TopbarAwareTopOffset,
      right: DesktopRightOffset,
    },
    mobileOffset: {
      top: TopbarAwareTopOffset,
      right: MobileHorizontalOffset,
      left: MobileHorizontalOffset,
    },
  }
}
