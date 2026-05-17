import React, {
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useRef,
} from 'react'
import { useLatest, useUnmount } from 'ahooks'

import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'
import {
  AnchoredPopover,
  type AnchoredPopoverAnchorProps,
} from '@velaros/ui-foundation/overlays/AnchoredPopover'

import { cn } from '../lib/cn'

const cascadingMenuClasses = {
  item: 'velar-cascading-menu-item',
  itemLabel: 'velar-cascading-menu-item-label',
  check: 'velar-cascading-menu-check',
  count: 'velar-cascading-menu-count',
  disclosure: 'velar-cascading-menu-disclosure',
  header: 'velar-cascading-menu-header',
  sectionList: 'velar-cascading-menu-section-list',
  icon: 'velar-cascading-menu-icon',
  allowOverflowPanel: 'velar-cascading-menu-allow-overflow-panel',
  nestedSubmenuPanel: 'velar-cascading-menu-nested-submenu-panel',
} as const

type CascadingMenuSide = ComponentPropsWithoutRef<typeof AnchoredPopover>['side']
type CascadingMenuAlign = ComponentPropsWithoutRef<typeof AnchoredPopover>['align']
type CascadingMenuWidthStrategy = ComponentPropsWithoutRef<typeof AnchoredPopover>['widthStrategy']
type CascadingMenuAnchor = ComponentPropsWithoutRef<typeof AnchoredPopover>['anchor']

export type CascadingMenuSubmenuLayout = 'flyout' | 'inline'

interface CascadingMenuPanelProps extends React.ComponentPropsWithoutRef<'div'> {}
type CascadingMenuItemProps<T extends HTMLElement> = React.HTMLAttributes<T> & {
  [key: `data-${string}`]: string | undefined
}

export interface CascadingMenuRenderProps {
  activeSubmenuId: Nullable<string>
  classes: typeof cascadingMenuClasses
  close: () => void
  closeSubmenus: () => void
  getLeafItemProps: <T extends HTMLElement>(
    options?: CascadingMenuItemProps<T>
  ) => CascadingMenuItemProps<T>
  getPrimaryPanelProps: (options?: CascadingMenuPanelProps) => CascadingMenuPanelProps
  getSubmenuPanelProps: (options?: CascadingMenuPanelProps) => CascadingMenuPanelProps
  getSubmenuTriggerProps: <T extends HTMLElement>(
    submenuId: string,
    options?: CascadingMenuItemProps<T>
  ) => CascadingMenuItemProps<T>
  openSubmenu: (submenuId: Nullable<string>) => void
}

export interface CascadingMenuProps {
  activeSubmenuId: Nullable<string>
  align?: CascadingMenuAlign
  anchor: CascadingMenuAnchor
  anchorClassName?: string
  autoCloseOnPointerLeave?: boolean
  children: (props: CascadingMenuRenderProps) => ReactNode
  className?: string
  closeDelayMs?: number
  onActiveSubmenuChange: (submenuId: Nullable<string>) => void
  onCloseSubmenus?: () => void
  onOpenChange: (open: boolean) => void
  open: boolean
  side?: CascadingMenuSide
  sideOffset?: number
  style?: CSSProperties
  submenuAlign?: 'top' | 'bottom'
  /** `flyout`: submenu panels open to the side (default). `inline`: stack submenus below the primary panel for narrow anchors. */
  submenuLayout?: CascadingMenuSubmenuLayout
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
  submenuLayout = 'flyout',
  widthStrategy = 'content',
}: CascadingMenuProps): ReactElement {
  const closeTimerRef = useRef<TimerLease>(null)
  const timersRef = useRef<TimerScope>(null)
  const onActiveSubmenuChangeLatest = useLatest(onActiveSubmenuChange)
  const onCloseSubmenusLatest = useLatest(onCloseSubmenus)
  const onOpenChangeLatest = useLatest(onOpenChange)
  if (!timersRef.current) {
    timersRef.current = new TimerScope({ name: 'CascadingMenu' })
  }

  const clearSubmenuCloseTimer = useCallback((): void => {
    closeTimerRef.current?.cancel()
    closeTimerRef.current = null
  }, [])

  const closeSubmenus = useCallback((): void => {
    clearSubmenuCloseTimer()
    onActiveSubmenuChangeLatest.current(null)
    onCloseSubmenusLatest.current?.()
  }, [clearSubmenuCloseTimer])

  const scheduleSubmenuClose = useCallback((): void => {
    clearSubmenuCloseTimer()
    closeTimerRef.current =
      (<T,>(value: T) => (isPresent(value) ? value : null))(timersRef.current?.after(closeDelayMs, () => {
        onActiveSubmenuChangeLatest.current(null)
        onCloseSubmenusLatest.current?.()
        closeTimerRef.current = null
      }))
  }, [clearSubmenuCloseTimer, closeDelayMs])

  const openSubmenu = useCallback(
    (submenuId: Nullable<string>): void => {
      clearSubmenuCloseTimer()
      onActiveSubmenuChangeLatest.current(submenuId)
    },
    [clearSubmenuCloseTimer]
  )

  const setMenuOpen = useCallback(
    (nextOpen: boolean): void => {
      if (!nextOpen) {
        closeSubmenus()
      }

      onOpenChangeLatest.current(nextOpen)
    },
    [closeSubmenus]
  )

  const close = useCallback((): void => {
    setMenuOpen(false)
  }, [setMenuOpen])

  const scheduleMenuClose = useCallback((): void => {
    clearSubmenuCloseTimer()
    closeTimerRef.current =
      (<T,>(value: T) => (isPresent(value) ? value : null))(timersRef.current?.after(closeDelayMs, () => {
        setMenuOpen(false)
        closeTimerRef.current = null
      }))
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
    (anchorProps: AnchoredPopoverAnchorProps): ReactElement =>
      anchor({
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
      }),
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
      className: cn('velar-cascading-menu-primary-panel', options.className),
      onPointerMove: composeHandler(options.onPointerMove, handlePrimaryPointerMove),
    }),
    [handlePrimaryPointerMove]
  )

  const getSubmenuPanelProps = useCallback(
    (options: CascadingMenuPanelProps = {}): CascadingMenuPanelProps => ({
      ...options,
      className: cn('velar-cascading-menu-submenu-panel', options.className),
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

  useUnmount(() => {
    timersRef.current?.dispose()
  })

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setMenuOpen}
      anchorClassName={anchorClassName}
      className={cn('velar-cascading-menu-content', className)}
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
        className={'velar-cascading-menu-grid'}
        data-submenu-align={submenuAlign}
        data-submenu-layout={submenuLayout}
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
          classes: cascadingMenuClasses,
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
