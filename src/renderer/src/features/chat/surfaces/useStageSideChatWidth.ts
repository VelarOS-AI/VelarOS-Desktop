/**
 * 通用舞台的**侧边聊天宽度策略**（钳制 + CSS 变量），供采用左右分栏的舞台复用。
 *
 * ## 判决：为什么共用而不是各写一套
 * 「画面在左、聊天在右」的 Desktop 舞台统一复用这组宿主布局数字：主区最小宽度、
 * 侧栏上下限与 CSS 变量。pointer 生命周期、光标和选择态还原由 Platform `usePointerResize`
 * 统一维护，宽度方向与边界仍属于 Desktop 舞台。
 *
 * ## 镜像 ref 是必需的，不是优化
 * 拖拽回调要在**同一帧**读到新宽度，而 state 下一帧才到。少了 ref，快速拖动会用上一帧的宽度
 * 算下一步偏移，手感表现为「跟不上鼠标 + 回弹」。
 */
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

import { usePointerResize } from '@velaros-ai/ui/hooks/usePointerResize'

/** 侧边聊天默认 / 上下限宽度，以及主区必须保住的最小宽度（px）。 */
const DefaultStageSideChatWidth = 456
const MinimumStageSideChatWidth = 352
const MaximumStageSideChatWidth = 720
const MinimumStageMainPaneWidth = 520

export function clampStageSideChatWidth(width: number, containerWidth = window.innerWidth): number {
  const availableMaximumWidth =
    containerWidth > 0
      ? Math.max(
          MinimumStageSideChatWidth,
          Math.min(MaximumStageSideChatWidth, containerWidth - MinimumStageMainPaneWidth)
        )
      : MaximumStageSideChatWidth

  return Math.max(MinimumStageSideChatWidth, Math.min(availableMaximumWidth, width))
}

export function resolveStageSideChatResizeWidth(
  startWidth: number,
  deltaX: number,
  containerWidth: number
): number {
  // 把手挂在侧栏**左沿**，所以往左拖是变宽：水平偏移取反。
  return clampStageSideChatWidth(startWidth - deltaX, containerWidth)
}

interface StageSideChatResizeContext {
  containerWidth: number
  startWidth: number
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

  const beginResize = usePointerResize<'side-chat', StageSideChatResizeContext>({
    cursor: 'col-resize',
    onResizeStart: () => ({
      startWidth: widthRef.current,
      containerWidth: window.innerWidth,
    }),
    onResize: (_target, move, context) => {
      const nextWidth = resolveStageSideChatResizeWidth(
        context.startWidth,
        move.deltaX,
        context.containerWidth
      )
      widthRef.current = nextWidth
      setWidth(nextWidth)
    },
  })

  const onResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      beginResize('side-chat', event)
    },
    [beginResize]
  )

  return {
    width,
    style: { '--chat-stage-side-chat-width': `${width}px` } as CSSProperties,
    onResizePointerDown,
  }
}
