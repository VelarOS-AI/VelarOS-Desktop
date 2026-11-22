import type { ReactElement, ReactNode } from 'react'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'

import styles from '@/styles/components/shell/PageTabsHeader.module.css'

interface PageTab {
  value: string
  label: string
  tourId?: string
}

interface PageTabsHeaderProps {
  title: ReactNode
  tabs: readonly PageTab[]
  className?: string
  titleId?: string
  tabsLabel?: string
}

const cx = StyleUtils.bindCx(styles)

export function PageTabsHeader({
  title,
  tabs,
  className,
  titleId,
  tabsLabel,
}: PageTabsHeaderProps): ReactElement {
  return (
    <header className={StyleUtils.cn(cx('header'), className)}>
      <h1 id={titleId} className={styles.title}>
        {title}
      </h1>
      <TabsList aria-label={tabsLabel} className={styles.tabs}>
        {tabs.map(({ value, label, tourId }) => (
          <TabsTrigger key={value} value={value} data-tour-id={tourId}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </header>
  )
}
