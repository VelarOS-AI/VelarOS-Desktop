import React, { memo, type ReactNode } from 'react'

import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'

interface WidgetToolShellProps {
  title: string
  actions?: ReactNode
  children: ReactNode
}

const WidgetToolShell = memo(function WidgetToolShell({
  title,
  actions,
  children,
}: WidgetToolShellProps): React.ReactElement {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.title} title={title}>
          {title}
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </header>
      <div className={styles.body}>{children}</div>
    </div>
  )
})

export { WidgetToolShell }
