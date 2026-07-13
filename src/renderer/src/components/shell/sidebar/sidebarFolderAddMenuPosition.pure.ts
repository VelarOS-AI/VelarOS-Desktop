interface RectLike {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
}

interface SizeLike {
  readonly width: number
  readonly height: number
}

interface ResolveSidebarFolderAddMenuPositionOptions {
  readonly anchorRect: RectLike
  readonly sidebarRect: RectLike
  readonly viewport: SizeLike
}

export interface SidebarFolderAddMenuPosition {
  readonly top: number
  readonly left: number
}

const MENU_GAP = 8
const VIEWPORT_MARGIN = 8
// 四个固定 28px 操作项、三个 4px 间距、上下 4px padding 和 1px 边框。
const MENU_WIDTH = 38
const MENU_HEIGHT = 134

/**
 * 文件夹新增菜单优先放在整个侧边栏之外，并与触发按钮垂直居中，避免视觉上向下漂移。
 * 视口右侧不足时退到侧边栏左侧；靠近上下边缘时夹取到可见范围内。
 */
export function resolveSidebarFolderAddMenuPosition({
  anchorRect,
  sidebarRect,
  viewport,
}: ResolveSidebarFolderAddMenuPositionOptions): SidebarFolderAddMenuPosition {
  const rightSideLeft = sidebarRect.right + MENU_GAP
  const leftSideLeft = sidebarRect.left - MENU_GAP - MENU_WIDTH
  const fitsRight = rightSideLeft + MENU_WIDTH <= viewport.width - VIEWPORT_MARGIN
  const fitsLeft = leftSideLeft >= VIEWPORT_MARGIN

  const left = fitsRight
    ? rightSideLeft
    : fitsLeft
      ? leftSideLeft
      : Math.max(VIEWPORT_MARGIN, viewport.width - VIEWPORT_MARGIN - MENU_WIDTH)
  const anchorCenterY = (anchorRect.top + anchorRect.bottom) / 2
  const centeredTop = anchorCenterY - MENU_HEIGHT / 2
  const maxTop = Math.max(VIEWPORT_MARGIN, viewport.height - VIEWPORT_MARGIN - MENU_HEIGHT)
  const top = Math.min(Math.max(centeredTop, VIEWPORT_MARGIN), maxTop)

  return { top, left }
}
