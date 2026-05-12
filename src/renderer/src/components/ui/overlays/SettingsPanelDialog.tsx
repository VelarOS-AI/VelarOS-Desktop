import * as DialogPrimitive from '@radix-ui/react-dialog'
import { XIcon } from '@phosphor-icons/react'
import { type ReactElement, type ReactNode } from 'react'
import { IconButton } from '@/components/ui/buttons/IconButton'
import { StyleUtils } from '@/utils/style/style.utils'
import dialogPrimitives from '@/styles/ui/Dialog.module.css'
import styles from '@/styles/ui/SettingsPanelDialog.module.css'

const Dialog = DialogPrimitive.Root
const DialogPortal = DialogPrimitive.Portal
const DialogClose = DialogPrimitive.Close

export interface SettingsPanelDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  /** Shown on the right of the title row (e.g. status badges). */
  titleAddon?: ReactNode
  description?: ReactNode
  /**
   * `soft`: borderless header/body/footer bands with a light fill (Velar settings / inspect dialogs).
   * `standard`: hairline dividers between chrome regions.
   */
  chroming?: 'standard' | 'soft'
  /** Default `lg` — wide forms use `xl` or `wide` */
  size?: 'md' | 'lg' | 'xl' | 'wide' | 'viewport60'
  children: ReactNode
  footer?: ReactNode
  className?: string
  bodyClassName?: string
  showClose?: boolean
}

const sizeClass: Record<NonNullable<SettingsPanelDialogProps['size']>, string> = {
  md: styles.sizeMd,
  lg: styles.sizeLg,
  xl: styles.sizeXl,
  wide: styles.sizeWide,
  viewport60: styles.sizeViewport60,
}

export function SettingsPanelDialog({
  open,
  onOpenChange,
  title,
  titleAddon,
  description,
  chroming = 'standard',
  size = 'lg',
  children,
  footer,
  className,
  bodyClassName,
  showClose = true,
}: SettingsPanelDialogProps): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogPrimitive.Overlay
          data-slot="settings-panel-dialog-overlay"
          className={dialogPrimitives.overlay}
        />
        <DialogPrimitive.Content
          data-slot="settings-panel-dialog"
          className={StyleUtils.cx(
            styles.shell,
            sizeClass[size],
            chroming === 'soft' && styles.chromingSoft,
            className,
          )}
        >
          <div className={styles.header}>
            <div className={styles.titleRow}>
              <DialogPrimitive.Title className={styles.title}>{title}</DialogPrimitive.Title>
              {titleAddon ? <div className={styles.titleAddon}>{titleAddon}</div> : null}
            </div>
            {!!description && (
              <DialogPrimitive.Description className={styles.description}>
                {description}
              </DialogPrimitive.Description>
            )}
          </div>

          <div className={StyleUtils.cx(styles.body, bodyClassName)}>{children}</div>

          {!!footer && (
            <div className={styles.footer}>
              <div className={styles.footerInner}>{footer}</div>
            </div>
          )}

          {showClose && (
            <DialogClose asChild>
              <IconButton label="Close dialog" size="icon-sm" className={styles.closeButton}>
                <XIcon size={16} />
              </IconButton>
            </DialogClose>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}

SettingsPanelDialog.displayName = 'SettingsPanelDialog'
