import { XIcon } from '@phosphor-icons/react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type ReactElement,
} from 'react'
import { IconButton } from '@/components/ui/buttons/IconButton'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Dialog.module.css'

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger
const DialogPortal = DialogPrimitive.Portal
const DialogClose = DialogPrimitive.Close

const cx = StyleUtils.bindCx(styles)

export const DialogOverlay = forwardRef<
  ElementRef<typeof DialogPrimitive.Overlay>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(
  ({ className, ...props }, ref): ReactElement => (
    <DialogPrimitive.Overlay
      ref={ref}
      data-slot="dialog-overlay"
      className={StyleUtils.cn(styles.overlay, className)}
      {...props}
    />
  )
)

DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

export interface DialogContentProps extends ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  showClose?: boolean
}

export const DialogContent = forwardRef<
  ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  ({ className, children, showClose = true, ...props }, ref): ReactElement => (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        data-slot="dialog-content"
        className={StyleUtils.cn(styles.content, className)}
        {...props}
      >
        {children}
        {showClose && (
          <DialogClose asChild>
            <IconButton label="Close dialog" size="icon-sm" className={styles.closeButton}>
              <XIcon size={16} />
            </IconButton>
          </DialogClose>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
)

DialogContent.displayName = DialogPrimitive.Content.displayName

export const DialogHeader = ({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>): ReactElement => (
  <div data-slot="dialog-header" className={StyleUtils.cn(styles.header, className)} {...props} />
)

export const DialogFooter = ({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>): ReactElement => (
  <div data-slot="dialog-footer" className={StyleUtils.cn(styles.footer, className)} {...props} />
)

export const DialogTitle = forwardRef<
  ElementRef<typeof DialogPrimitive.Title>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(
  ({ className, ...props }, ref): ReactElement => (
    <DialogPrimitive.Title
      ref={ref}
      data-slot="dialog-title"
      className={StyleUtils.cn(styles.title, className)}
      {...props}
    />
  )
)

DialogTitle.displayName = DialogPrimitive.Title.displayName

export const DialogDescription = forwardRef<
  ElementRef<typeof DialogPrimitive.Description>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(
  ({ className, ...props }, ref): ReactElement => (
    <DialogPrimitive.Description
      ref={ref}
      data-slot="dialog-description"
      className={StyleUtils.cn(styles.description, className)}
      {...props}
    />
  )
)

DialogDescription.displayName = DialogPrimitive.Description.displayName

export { Dialog, DialogClose, DialogPortal, DialogTrigger }
