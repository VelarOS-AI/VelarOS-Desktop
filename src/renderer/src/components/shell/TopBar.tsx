import type { ReactElement, ReactNode } from 'react'

import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'

import { useWindowDragRegion } from '@/hooks/ui/useWindowDragRegion'

import styles from '@/styles/components/shell/TopBar.module.css'

interface TopBarProps {
  rightSlot?: ReactNode
}

/** 窗口顶栏：整条可拖动窗口，右侧放当前页面的操作按钮。 */
export function TopBar({ rightSlot }: TopBarProps): ReactElement {
  const { dragProps, noDragProps } = useWindowDragRegion()

  return (
    <header {...dragProps} className={styles.root}>
      <Inline {...noDragProps} className={styles.actions} gap="sm">
        {rightSlot}
      </Inline>
    </header>
  )
}
