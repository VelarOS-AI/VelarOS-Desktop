// 将窗口内的动作限制在当前显示器和可见区域的交集里。
import type { PointerFeedback } from '../../domain/types/CuaTypes'

export interface PointerFrame {
  left: number
  top: number
  width: number
  height: number
  x: number
  y: number
  dx: number
  dy: number
  motion: PointerFeedback['motion']
}

export function pointerFrame(
  feedback: PointerFeedback,
  panel: Electron.Rectangle,
  tip: Electron.Point,
  scale: number
): Nullable<PointerFrame> {
  const { x, y, clip, motion } = feedback
  if (!clip) return null
  const px = tip.x - panel.x
  const py = tip.y - panel.y
  if (px < 0 || py < 0 || px >= panel.width || py >= panel.height) return null
  const left = Math.max(0, px - Math.floor((x - clip.x) / scale))
  const top = Math.max(0, py - Math.floor((y - clip.y) / scale))
  const right = Math.min(panel.width, px + Math.floor((clip.x + clip.width - x) / scale))
  const bottom = Math.min(panel.height, py + Math.floor((clip.y + clip.height - y) / scale))
  if (right <= px || bottom <= py) return null
  // 可见区域是凸矩形。终点跨屏或超出裁切时，只在起点显示抓取反馈。
  let dx = 0
  let dy = 0
  if (motion.kind === 'drag') {
    const offsetX = (motion.to.x - x) / scale
    const offsetY = (motion.to.y - y) / scale
    if (
      px + offsetX >= left &&
      px + offsetX < right &&
      py + offsetY >= top &&
      py + offsetY < bottom
    ) {
      dx = offsetX
      dy = offsetY
    }
  }
  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
    x: px - left,
    y: py - top,
    dx,
    dy,
    motion,
  }
}
