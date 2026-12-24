/** 聊天顶栏的绑定按钮与弹层共用可访问名称和展开状态。 */
import type { ReactElement, ReactNode } from 'react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface BindingPickerProps {
  open: boolean
  onOpenChange(open: boolean): void
  label: string
  title: string
  showHeading?: boolean
  name: Nullable<string>
  icon: ReactNode
  extraCount?: number
  children: ReactNode
}

export function BindingPicker({
  open,
  onOpenChange,
  label,
  title,
  showHeading = true,
  name,
  icon,
  extraCount = 0,
  children,
}: BindingPickerProps): ReactElement {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <Button
          size={name ? 'sm' : 'icon-sm'}
          variant="ghost"
          className={styles.bindingTrigger}
          aria-label={name ? `${title} · ${name}` : label}
          title={name ?? label}
          aria-expanded={open}
          aria-haspopup="dialog"
          data-active={open}
          onClick={() => onOpenChange(!open)}
        >
          {icon}
          {name && <span className={styles.bindingName}>{name}</span>}
          {extraCount > 0 && <span className={styles.bindingCount}>+{extraCount}</span>}
        </Button>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={8}
        widthStrategy="content"
        className={styles.resourcePanel}
        role="dialog"
        aria-label={title}
      >
        {showHeading && <strong className={styles.resourceHeading}>{title}</strong>}
        {children}
      </PopoverContent>
    </Popover>
  )
}
