import { type ReactElement, type ReactNode } from 'react'
import { XIcon } from '@phosphor-icons/react'
import * as DialogPrimitive from '@radix-ui/react-dialog'

import { IconButton } from '@velaros/ui-foundation/buttons/IconButton'

import { cn } from '../lib/cn'

const Dialog = DialogPrimitive.Root
const DialogPortal = DialogPrimitive.Portal
const DialogClose = DialogPrimitive.Close

export interface SettingsPanelDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  /** Shown immediately after the title (e.g. status pills). */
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
  md: 'velar-settings-panel-dialog-size-md',
  lg: 'velar-settings-panel-dialog-size-lg',
  xl: 'velar-settings-panel-dialog-size-xl',
  wide: 'velar-settings-panel-dialog-size-wide',
  viewport60: 'velar-settings-panel-dialog-size-viewport60',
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
          className="velar-dialog-overlay"
        />
        <DialogPrimitive.Content
          data-slot="settings-panel-dialog"
          className={cn(
            'velar-settings-panel-dialog-shell',
            sizeClass[size],
            chroming === 'soft' && 'velar-settings-panel-dialog-chroming-soft',
            className,
          )}
        >
          <div className={'velar-settings-panel-dialog-header'}>
            <div className={'velar-settings-panel-dialog-title-row'}>
              <div className={'velar-settings-panel-dialog-title-cluster'}>
                <DialogPrimitive.Title className={'velar-settings-panel-dialog-title'}>{title}</DialogPrimitive.Title>
                {titleAddon ? (
                  <div className={'velar-settings-panel-dialog-title-addon'}>{titleAddon}</div>
                ) : null}
              </div>
            </div>
            {!!description && (
              <DialogPrimitive.Description className={'velar-settings-panel-dialog-description'}>
                {description}
              </DialogPrimitive.Description>
            )}
          </div>

          <div className={cn('velar-settings-panel-dialog-body', bodyClassName)}>{children}</div>

          {!!footer && (
            <div className={'velar-settings-panel-dialog-footer'}>
              <div className={'velar-settings-panel-dialog-footer-inner'}>{footer}</div>
            </div>
          )}

          {showClose && (
            <DialogClose asChild>
              <IconButton label="Close dialog" size="icon-sm" className={'velar-settings-panel-dialog-close-button'}>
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
