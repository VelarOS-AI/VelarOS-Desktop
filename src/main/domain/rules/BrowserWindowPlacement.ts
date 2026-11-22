import type { Rectangle } from 'electron'

const PreferredWidth = 880
const PreferredHeight = 640
const MinimumWidth = 560
const MinimumHeight = 360
/** 相对主窗口居中，限制在它所在显示器的可用区域内。 */
export function resolveBrowserWindowPlacement(
  workArea: Rectangle,
  desktop: Nullable<Rectangle>
): Rectangle & { minWidth: number; minHeight: number } {
  const anchor = desktop ?? workArea
  const width = Math.min(PreferredWidth, workArea.width)
  const height = Math.min(PreferredHeight, workArea.height)
  const x = Math.round(anchor.x + (anchor.width - width) / 2)
  const y = Math.round(anchor.y + (anchor.height - height) / 2)
  return {
    x: Math.min(workArea.x + workArea.width - width, Math.max(workArea.x, x)),
    y: Math.min(workArea.y + workArea.height - height, Math.max(workArea.y, y)),
    width,
    height,
    minWidth: Math.min(MinimumWidth, width),
    minHeight: Math.min(MinimumHeight, height),
  }
}
