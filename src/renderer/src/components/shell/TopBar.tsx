import type { ReactElement, ReactNode } from 'react'

import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'

import { useWindowDragRegion } from '@/hooks/ui/useWindowDragRegion'

import styles from '@/styles/components/shell/TopBar.module.css'

interface TopBarProps {
  leftSlot?: ReactNode
  rightSlot?: ReactNode
}

/** 窗口顶栏：两侧放页面操作，中间保留窗口拖动区域。 */
export function TopBar({ leftSlot, rightSlot }: TopBarProps): ReactElement {
  const { dragProps, noDragProps } = useWindowDragRegion()

  return (
    <header {...dragProps} className={styles.root}>
      <div {...noDragProps} className={styles.leftActions}>
        {leftSlot}
      </div>
      <Inline {...noDragProps} className={styles.rightActions} gap="sm">
        {rightSlot}
      </Inline>
    </header>
  )
}
