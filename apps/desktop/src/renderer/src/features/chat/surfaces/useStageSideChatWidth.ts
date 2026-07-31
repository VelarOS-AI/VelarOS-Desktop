/**
 * 舞台空间的**侧边聊天宽度机制**（钳制 + 拖拽 + CSS 变量），浏览器与游戏空间共用一份。
 *
 * ## 判决：为什么共用而不是各写一套
 * 「画面在左、聊天在右」这套布局本来只有浏览器空间有；游戏空间要同一形态时，正解是复用这条
 * 机制而不是再造第三套（用户长期要求「能收敛就收敛」）。真正会漂的不是 JSX，是这几个数字与
 * 那段 pointer 记账：主区最小宽度、侧栏上下限、拖拽时的 `body.style` 还原。两份拷贝在第一次
 * 调手感时就会分家，表现成「浏览器空间能拖到 352、游戏空间拖到 400 就卡住」。
 *
 * ## 镜像 ref 是必需的，不是优化
 * 拖拽回调要在**同一帧**读到新宽度，而 state 下一帧才到。少了 ref，快速拖动会用上一帧的宽度
 * 算下一步偏移，手感表现为「跟不上鼠标 + 回弹」。
 */
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

/** 侧边聊天默认 / 上下限宽度，以及主区必须保住的最小宽度（px）。 */
const DefaultStageSideChatWidth = 456
const MinimumStageSideChatWidth = 352
const MaximumStageSideChatWidth = 720
const MinimumStageMainPaneWidth = 520

function clampStageSideChatWidth(width: number, containerWidth = window.innerWidth): number {
  const availableMaximumWidth =
    containerWidth > 0
      ? Math.max(
          MinimumStageSideChatWidth,
          Math.min(MaximumStageSideChatWidth, containerWidth - MinimumStageMainPaneWidth)
        )
      : MaximumStageSideChatWidth

  return Math.max(MinimumStageSideChatWidth, Math.min(availableMaximumWidth, width))
}

interface StageSideChatWidthModel {
  width: number
  /** 落到侧栏容器上的 CSS 变量（类名在 `ChatWindow.module.css` 的 `stageResizableSidePane`）。 */
  style: CSSProperties
  onResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
}

export function useStageSideChatWidth(active: boolean): StageSideChatWidthModel {
  const [width, setWidth] = useState(DefaultStageSideChatWidth)
  const widthRef = useRef(width)

  useEffect(() => {
    widthRef.current = width
  }, [width])

  const syncWidth = useCallback((): void => {
    setWidth((currentWidth) => {
      const nextWidth = clampStageSideChatWidth(currentWidth)
      widthRef.current = nextWidth
      return nextWidth
    })
  }, [])

  useEffect(() => {
    syncWidth()

    window.addEventListener('resize', syncWidth)
    return () => {
      window.removeEventListener('resize', syncWidth)
    }
  }, [active, syncWidth])

  const onResizePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault()

    const startX = event.clientX
    const startWidth = widthRef.current
    const containerWidth = window.innerWidth
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const handlePointerMove = (moveEvent: PointerEvent): void => {
      // 把手挂在侧栏**左沿**，所以往左拖是变宽：偏移取反。
      const nextWidth = clampStageSideChatWidth(
        startWidth - (moveEvent.clientX - startX),
        containerWidth
      )
      widthRef.current = nextWidth
      setWidth(nextWidth)
    }

    const handlePointerUp = (): void => {
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      document.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('pointerup', handlePointerUp)
      document.removeEventListener('pointercancel', handlePointerUp)
    }

    document.addEventListener('pointermove', handlePointerMove)
    document.addEventListener('pointerup', handlePointerUp)
    document.addEventListener('pointercancel', handlePointerUp)
  }, [])

  return {
    width,
    style: { '--chat-stage-side-chat-width': `${width}px` } as CSSProperties,
    onResizePointerDown,
  }
}
