import React, { memo } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/AppShell.module.css'

interface AppShellProps {
  sidebar: React.ReactNode
  header?: React.ReactNode
  sidebarCollapsed?: boolean
  children: React.ReactNode
  /**
   * When true, root/main avoid `100vh` so the shell fits a parent height (component library, stories).
   * Pair with a wrapper `style={{ height: … }}` or `className="h-[…]"` on the parent.
   */
  embedded?: boolean
  /** Merged onto the root node (e.g. constrain height in embeds / previews). */
  className?: string
}

const cx = StyleUtils.bindCx(styles)

export const AppShell = memo(({
  sidebar,
  header,
  sidebarCollapsed = false,
  children,
  embedded = false,
  className,
}: AppShellProps): React.ReactElement => (
  <div className={cx('root', embedded && 'rootEmbedded', className)}>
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
