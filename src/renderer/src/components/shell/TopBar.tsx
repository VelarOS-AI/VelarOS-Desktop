import { type ReactElement, type ReactNode, useLayoutEffect, useRef } from 'react'

import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'

import { useWindowDragRegion } from '@/hooks/ui/useWindowDragRegion'

import styles from '@/styles/components/shell/TopBar.module.css'

interface TopBarProps {
  chatRail?: LooseOptional<HTMLDivElement>
  leftSlot?: ReactNode
  centerSlot?: ReactNode
  rightSlot?: ReactNode
}

/** 窗口顶栏：两侧放页面操作，中间保留窗口拖动区域。 */
export function TopBar({ chatRail, leftSlot, centerSlot, rightSlot }: TopBarProps): ReactElement {
  const { dragProps, noDragProps } = useWindowDragRegion()

  const headerRef = useRef<Nullable<HTMLElement>>(null)
  // 标题跟随实际聊天列。堆叠、隐藏或全屏预览时恢复顶栏居中。
  useLayoutEffect(() => {
    const header = headerRef.current
    if (!header || !chatRail) return
    const align = (): void => {
      const width = chatRail.clientWidth
      if (width) header.style.setProperty('--chat-column-width', `${width}px`)
      else header.style.removeProperty('--chat-column-width')
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(chatRail)
    return () => {
      observer.disconnect()
      header.style.removeProperty('--chat-column-width')
    }
  }, [chatRail])

  return (
    <header {...dragProps} ref={headerRef} className={styles.root}>
      <div {...noDragProps} className={styles.leftActions}>
        {leftSlot}
      </div>
      <div className={styles.center}>{centerSlot}</div>
      <Inline {...noDragProps} className={styles.rightActions} gap="sm">
        {rightSlot}
      </Inline>
    </header>
  )
}
