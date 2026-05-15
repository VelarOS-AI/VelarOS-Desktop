import React, { memo } from 'react'

import { cn } from '@velaros/ui-foundation/lib/cn'

interface AppShellProps {
  sidebar: React.ReactNode
  header?: React.ReactNode
  sidebarCollapsed?: boolean
  children: React.ReactNode
  /**
   * When true, root/main avoid `100vh` so the shell fits a parent height (component library, stories).
   * Pair with a wrapper `style={{ height: … }}` or `className="h-[…]"` on the parent.
   * 为 true 时不使用 100vh，便于嵌入 Story/组件库外层定高容器。
   */
  embedded?: boolean
  /** Merged onto the root node (e.g. constrain height in embeds / previews). */
  className?: string
}

export const AppShell = memo(
  ({
    sidebar,
    header,
    sidebarCollapsed = false,
    children,
    embedded = false,
    className,
  }: AppShellProps): React.ReactElement => (
    <div
      className={cn('velar-app-shell', embedded && 'velar-app-shell-root-embedded', className)}
    >
      {sidebar}
      <main
        className={cn(
          'velar-app-shell-main',
          sidebarCollapsed ? 'velar-app-shell-collapsed' : 'velar-app-shell-expanded'
        )}
      >
        {header}
        <section className="velar-app-shell-content">{children}</section>
      </main>
    </div>
  )
)

AppShell.displayName = 'AppShell'
