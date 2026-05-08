import React, {
  useCallback,
  useEffect,
  useRef,
  type CSSProperties,
  type ComponentPropsWithoutRef,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { AnchoredPopover, type AnchoredPopoverAnchorProps } from '@/components/ui/overlays/AnchoredPopover'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/CascadingMenu.module.css'

type CascadingMenuSide = ComponentPropsWithoutRef<typeof AnchoredPopover>['side']
type CascadingMenuAlign = ComponentPropsWithoutRef<typeof AnchoredPopover>['align']
type CascadingMenuWidthStrategy =
  ComponentPropsWithoutRef<typeof AnchoredPopover>['widthStrategy']
type CascadingMenuAnchor = ComponentPropsWithoutRef<typeof AnchoredPopover>['anchor']

interface CascadingMenuPanelProps extends React.ComponentPropsWithoutRef<'div'> {}
type CascadingMenuItemProps<T extends HTMLElement> = React.HTMLAttributes<T> & {
  [key: `data-${string}`]: string | undefined
}

export interface CascadingMenuRenderProps {
  activeSubmenuId: string | null
  classes: typeof styles
  close: () => void
  closeSubmenus: () => void
  getLeafItemProps: <T extends HTMLElement>(
    options?: CascadingMenuItemProps<T>
  ) => CascadingMenuItemProps<T>
  getPrimaryPanelProps: (
    options?: CascadingMenuPanelProps
  ) => CascadingMenuPanelProps
  getSubmenuPanelProps: (
    options?: CascadingMenuPanelProps
  ) => CascadingMenuPanelProps
  getSubmenuTriggerProps: <T extends HTMLElement>(
    submenuId: string,
    options?: CascadingMenuItemProps<T>
  ) => CascadingMenuItemProps<T>
  openSubmenu: (submenuId: string | null) => void
}

export interface CascadingMenuProps {
  activeSubmenuId: string | null
  align?: CascadingMenuAlign
  anchor: CascadingMenuAnchor
  anchorClassName?: string
  autoCloseOnPointerLeave?: boolean
  children: (props: CascadingMenuRenderProps) => ReactNode
  className?: string
  closeDelayMs?: number
  onActiveSubmenuChange: (submenuId: string | null) => void
  onCloseSubmenus?: () => void
  onOpenChange: (open: boolean) => void
  open: boolean
  side?: CascadingMenuSide
  sideOffset?: number
  style?: CSSProperties
  submenuAlign?: 'top' | 'bottom'
  widthStrategy?: CascadingMenuWidthStrategy
}

const DefaultCloseDelayMs = 220

function composeHandler<EventType>(
  userHandler: ((event: EventType) => void) | undefined,
  menuHandler: (event: EventType) => void
): (event: EventType) => void {
  return (event) => {
    userHandler?.(event)
    menuHandler(event)
  }
}

export function CascadingMenu({
  activeSubmenuId,
  align = 'start',
  anchor,
  anchorClassName,
  autoCloseOnPointerLeave = false,
  children,
  className,
  closeDelayMs = DefaultCloseDelayMs,
  onActiveSubmenuChange,
  onCloseSubmenus,
  onOpenChange,
  open,
  side = 'bottom',
  sideOffset = 8,
  style,
  submenuAlign = 'bottom',
  widthStrategy = 'content',
}: CascadingMenuProps): ReactElement {
  const closeTimerRef = useRef<number | null>(null)

  const clearSubmenuCloseTimer = useCallback((): void => {
    if (closeTimerRef.current === null) {
      return
    }

    window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
  }, [])

  const closeSubmenus = useCallback((): void => {
    clearSubmenuCloseTimer()
    onActiveSubmenuChange(null)
    onCloseSubmenus?.()
  }, [clearSubmenuCloseTimer, onActiveSubmenuChange, onCloseSubmenus])

  const scheduleSubmenuClose = useCallback((): void => {
    clearSubmenuCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      onActiveSubmenuChange(null)
      onCloseSubmenus?.()
      closeTimerRef.current = null
    }, closeDelayMs)
  }, [clearSubmenuCloseTimer, closeDelayMs, onActiveSubmenuChange, onCloseSubmenus])

  const openSubmenu = useCallback(
    (submenuId: string | null): void => {
      clearSubmenuCloseTimer()
      onActiveSubmenuChange(submenuId)
    },
    [clearSubmenuCloseTimer, onActiveSubmenuChange]
  )

  const setMenuOpen = useCallback(
    (nextOpen: boolean): void => {
      if (!nextOpen) {
        closeSubmenus()
      }

      onOpenChange(nextOpen)
    },
    [closeSubmenus, onOpenChange]
  )

  const close = useCallback((): void => {
    setMenuOpen(false)
  }, [setMenuOpen])

  const scheduleMenuClose = useCallback((): void => {
    clearSubmenuCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      setMenuOpen(false)
      closeTimerRef.current = null
    }, closeDelayMs)
  }, [clearSubmenuCloseTimer, closeDelayMs, setMenuOpen])

  const handleContentPointerLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>): void => {
      const nextTarget = event.relatedTarget

      if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
        clearSubmenuCloseTimer()
        return
      }

      if (autoCloseOnPointerLeave) {
        scheduleMenuClose()
        return
      }

      scheduleSubmenuClose()
    },
    [autoCloseOnPointerLeave, clearSubmenuCloseTimer, scheduleMenuClose, scheduleSubmenuClose]
  )

  const menuAnchor = useCallback(
    (anchorProps: AnchoredPopoverAnchorProps): ReactElement => {
      return anchor({
        ...anchorProps,
        getAnchorProps: (options) =>
          anchorProps.getAnchorProps({
            ...options,
            onPointerEnter: composeHandler(options?.onPointerEnter, () => {
              clearSubmenuCloseTimer()
            }),
            onPointerLeave: composeHandler(options?.onPointerLeave, () => {
              if (autoCloseOnPointerLeave) {
                scheduleMenuClose()
              }
            }),
          }),
      })
    },
    [anchor, autoCloseOnPointerLeave, clearSubmenuCloseTimer, scheduleMenuClose]
  )

  const handlePrimaryPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>): void => {
      const target = event.target

      if (
        target instanceof Element &&
        target.closest('[data-cascading-menu-submenu-trigger="true"]')
      ) {
        clearSubmenuCloseTimer()
        return
      }

      scheduleSubmenuClose()
    },
    [clearSubmenuCloseTimer, scheduleSubmenuClose]
  )

  const getPrimaryPanelProps = useCallback(
    (options: CascadingMenuPanelProps = {}): CascadingMenuPanelProps => ({
      ...options,
      className: StyleUtils.cn(styles.primaryPanel, options.className),
      onPointerMove: composeHandler(options.onPointerMove, handlePrimaryPointerMove),
    }),
    [handlePrimaryPointerMove]
  )

  const getSubmenuPanelProps = useCallback(
    (options: CascadingMenuPanelProps = {}): CascadingMenuPanelProps => ({
      ...options,
      className: StyleUtils.cn(styles.submenuPanel, options.className),
      onPointerEnter: composeHandler(options.onPointerEnter, () => clearSubmenuCloseTimer()),
    }),
    [clearSubmenuCloseTimer]
  )

  const getSubmenuTriggerProps = useCallback(
    <T extends HTMLElement>(
      submenuId: string,
      options: CascadingMenuItemProps<T> = {} as CascadingMenuItemProps<T>
    ): CascadingMenuItemProps<T> => ({
      ...options,
      'data-cascading-menu-submenu-trigger': 'true',
      'data-active': activeSubmenuId === submenuId ? 'true' : undefined,
      'aria-expanded': activeSubmenuId === submenuId,
      onFocus: composeHandler(options.onFocus, () => openSubmenu(submenuId)),
      onPointerEnter: composeHandler(options.onPointerEnter, () => openSubmenu(submenuId)),
    }),
    [activeSubmenuId, openSubmenu]
  )

  const getLeafItemProps = useCallback(
    <T extends HTMLElement>(
      options: CascadingMenuItemProps<T> = {} as CascadingMenuItemProps<T>
    ): CascadingMenuItemProps<T> => ({
      ...options,
      onPointerEnter: composeHandler(options.onPointerEnter, () => scheduleSubmenuClose()),
    }),
    [scheduleSubmenuClose]
  )

  useEffect(() => {
    return () => {
      clearSubmenuCloseTimer()
    }
  }, [clearSubmenuCloseTimer])

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setMenuOpen}
      anchorClassName={anchorClassName}
      className={StyleUtils.cn(styles.content, className)}
      side={side}
      align={align}
      sideOffset={sideOffset}
      widthStrategy={widthStrategy}
      style={style}
      anchor={menuAnchor}
      onPointerEnter={clearSubmenuCloseTimer}
      onPointerLeave={handleContentPointerLeave}
    >
      <div
        className={styles.grid}
        data-submenu-align={submenuAlign}
        onBlur={(event) => {
          const nextFocusedElement = event.relatedTarget

          if (
            nextFocusedElement instanceof Node &&
            event.currentTarget.contains(nextFocusedElement)
          ) {
            return
          }

          scheduleSubmenuClose()
        }}
      >
        {children({
          activeSubmenuId,
          classes: styles,
          close,
          closeSubmenus,
          getLeafItemProps,
          getPrimaryPanelProps,
          getSubmenuPanelProps,
          getSubmenuTriggerProps,
          openSubmenu,
        })}
      </div>
    </AnchoredPopover>
  )
}
