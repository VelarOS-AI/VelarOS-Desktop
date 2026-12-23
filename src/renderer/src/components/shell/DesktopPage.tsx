import { type ReactElement, type ReactNode, useId } from 'react'

import { Tabs, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'

import styles from '@/styles/components/shell/DesktopPage.module.css'

interface PageTabs {
  value: string
  onValueChange(value: string): void
  label?: string
  items: readonly { value: string; label: string; tourId?: string }[]
}

interface DesktopPageProps {
  title: string
  titleId?: string
  description?: string
  tabs?: PageTabs
  action?: ReactNode
  inlineAction?: boolean
  tourId?: string
  scroll?: 'page' | 'content'
  children: ReactNode
}

export function DesktopPage({
  title,
  titleId,
  description,
  tabs,
  action,
  inlineAction,
  tourId,
  scroll = 'page',
  children,
}: DesktopPageProps): ReactElement {
  const generatedId = useId()
  const headingId = titleId ?? generatedId
  const layout = (
    <div className={styles.content} data-tour-id={tourId}>
      <header className={styles.header} data-inline-action={inlineAction || undefined}>
        <h1 id={headingId} className={styles.title}>
          {title}
        </h1>
        {description && <p className={styles.description}>{description}</p>}
        {(tabs || action) && (
          <div className={styles.controls}>
            {tabs && (
              <TabsList aria-label={tabs.label ?? title} className={styles.tabs}>
                {tabs.items.map(({ value, label, tourId }) => (
                  <TabsTrigger key={value} value={value} data-tour-id={tourId}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            )}
            {action}
          </div>
        )}
      </header>
      {children}
    </div>
  )
  return (
    <main aria-labelledby={headingId} className={styles.root} data-scroll={scroll}>
      {tabs ? (
        <Tabs asChild value={tabs.value} onValueChange={tabs.onValueChange}>
          {layout}
        </Tabs>
      ) : (
        layout
      )}
    </main>
  )
}
