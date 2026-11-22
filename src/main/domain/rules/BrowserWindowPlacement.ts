import type { Rectangle } from 'electron'

const PreferredWidth = 880
const PreferredHeight = 640
const MinimumWidth = 560
const MinimumHeight = 360
const WindowGap = 16

/** 优先使用 Desktop 旁边的空间，其次使用另一块显示器，同屏空间不足时贴边。 */
export function resolveBrowserWindowPlacement(
  workArea: Rectangle,
  desktop: Nullable<Rectangle>,
  otherWorkAreas: readonly Rectangle[]
): Rectangle & { minWidth: number; minHeight: number } {
  const right = workArea.x + workArea.width
  const bottom = workArea.y + workArea.height
  if (!desktop) return place(workArea, true)

  const desktopRight = desktop.x + desktop.width
  const desktopBottom = desktop.y + desktop.height
  const beside = [
    {
      x: desktopRight + WindowGap,
      y: workArea.y,
      width: right - desktopRight - WindowGap,
      height: workArea.height,
    },
    { ...workArea, width: desktop.x - workArea.x - WindowGap },
    { ...workArea, y: desktopBottom + WindowGap, height: bottom - desktopBottom - WindowGap },
    { ...workArea, height: desktop.y - workArea.y - WindowGap },
  ]
  const fits = (area: Rectangle): boolean =>
    area.width >= MinimumWidth && area.height >= MinimumHeight
  const available = beside.find(fits) ?? otherWorkAreas.find(fits)
  if (available) return place(available, false, desktop.y)

  return place(workArea, right - desktopRight >= desktop.x - workArea.x, desktop.y)
}

function place(
  area: Rectangle,
  alignRight: boolean,
  top = area.y
): Rectangle & { minWidth: number; minHeight: number } {
  const width = Math.min(PreferredWidth, area.width)
  const height = Math.min(PreferredHeight, area.height)
  return {
    x: alignRight ? area.x + area.width - width : area.x,
    y: Math.min(area.y + area.height - height, Math.max(area.y, top)),
    width,
    height,
    minWidth: Math.min(MinimumWidth, width),
    minHeight: Math.min(MinimumHeight, height),
  }
}
