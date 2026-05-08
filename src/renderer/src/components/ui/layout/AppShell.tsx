import React, { memo } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/AppShell.module.css'

interface AppShellProps {
  sidebar: React.ReactNode
  header?: React.ReactNode
  sidebarCollapsed?: boolean
  children: React.ReactNode
}

const cx = StyleUtils.bindCx(styles)

export const AppShell = memo(({
  sidebar,
  header,
  sidebarCollapsed = false,
  children,
}: AppShellProps): React.ReactElement => (
  <div className={styles.root}>
    {sidebar}
    <main className={cx('main', sidebarCollapsed ? 'collapsed' : 'expanded')}>
      {header}
      <section className={styles.content}>
        {children}
      </section>
    </main>
  </div>
))

AppShell.displayName = 'AppShell'
