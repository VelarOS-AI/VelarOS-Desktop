// 侧栏菜单共用菜单项外观和键盘导航。
import type { ReactElement, ReactNode } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import styles from '@/styles/components/shell/Sidebar.module.css'

export function SidebarMenu({
  label,
  children,
}: {
  label: string
  children: ReactNode
}): ReactElement {
  return (
    <div
      role="menu"
      aria-label={label}
      onKeyDown={(event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled')
        )
        if (items.length === 0) return
        const index = items.findIndex((item) => item === document.activeElement)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        event.preventDefault()
        event.stopPropagation()
        items[next]?.focus()
      }}
    >
      {children}
    </div>
  )
}

export function SidebarMenuItem({
  icon,
  label,
  onSelect,
  tone,
  disabled,
}: {
  icon: ReactNode
  label: string
  onSelect(): void
  tone?: 'danger'
  disabled?: boolean
}): ReactElement {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      role="menuitem"
      className={styles.sessionContextMenuItem}
      data-tone={tone}
      disabled={disabled}
      onClick={onSelect}
    >
      {icon}
      <span>{label}</span>
    </Button>
  )
}
