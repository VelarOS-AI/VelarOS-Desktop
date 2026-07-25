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
  readonly viewport: SizeLike
}

export interface SidebarFolderAddMenuPosition {
  readonly top: number
  readonly left: number
}

const MENU_GAP = 8
const VIEWPORT_MARGIN = 8
// 三个固定 28px 操作项、两个 4px 间距、上下 4px padding 和 1px 边框。
const MENU_WIDTH = 38
const MENU_HEIGHT = 102

/** 文件夹新增菜单锚定在 + 按钮正下方；仅在视口空间不足时向内夹取或翻到上方。 */
export function resolveSidebarFolderAddMenuPosition({
  anchorRect,
  viewport,
}: ResolveSidebarFolderAddMenuPositionOptions): SidebarFolderAddMenuPosition {
  const anchorCenterX = (anchorRect.left + anchorRect.right) / 2
  const centeredLeft = anchorCenterX - MENU_WIDTH / 2
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - VIEWPORT_MARGIN - MENU_WIDTH)
  const left = Math.min(Math.max(centeredLeft, VIEWPORT_MARGIN), maxLeft)

  const belowTop = anchorRect.bottom + MENU_GAP
  const fitsBelow = belowTop + MENU_HEIGHT <= viewport.height - VIEWPORT_MARGIN
  const aboveTop = anchorRect.top - MENU_GAP - MENU_HEIGHT
  const maxTop = Math.max(VIEWPORT_MARGIN, viewport.height - VIEWPORT_MARGIN - MENU_HEIGHT)
  const preferredTop = fitsBelow ? belowTop : aboveTop
  const top = Math.min(Math.max(preferredTop, VIEWPORT_MARGIN), maxTop)

  return { top, left }
}
