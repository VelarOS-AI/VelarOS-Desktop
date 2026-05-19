import { type RefObject, useLayoutEffect, useState } from 'react'

import type { CascadingMenuSubmenuLayout } from '@velaros/ui-foundation'

/** 输入条小于此宽度时用堆叠子菜单，与窄侧栏一致，避免飞层挤出视窗 */
export const ChatComposerCascadingMenuInlineMaxWidthPx = 520

function isInsideDialog(el: Element): boolean {
  return !!el.closest('[role="dialog"], [role="alertdialog"]')
}

function readLayout(
  base: CascadingMenuSubmenuLayout | undefined,
  width: number,
  inDialog: boolean,
  lightContent: boolean
): CascadingMenuSubmenuLayout {
  if (base === 'inline') {
    return 'inline'
  }

  if (inDialog || width < ChatComposerCascadingMenuInlineMaxWidthPx || lightContent) {
    return 'inline'
  }

  return 'flyout'
}

/**
 * 在窄输入条、`dialog` 内、或「内容较少」时将 `flyout` 提升为 `inline`。
 * 若调用方已固定 `inline`，则不再改回 `flyout`。
 *
 * 加号菜单与模型级联若需不同的 `lightContent`，应对同一 `containerRef` 各调用一次本 hook
 * （各挂一条 ResizeObserver），避免把两路的「轻量」合成一个布尔值误伤另一端。
 */
export function useResponsiveCascadingSubmenuLayout(
  containerRef: RefObject<Nullable<HTMLElement>>,
  baseLayout: CascadingMenuSubmenuLayout | undefined,
  lightContent = false
): CascadingMenuSubmenuLayout {
  const [layout, setLayout] = useState<CascadingMenuSubmenuLayout>(
    () => baseLayout ?? 'flyout'
  )

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) {
      setLayout(baseLayout ?? 'flyout')
      return
    }

    const apply = (): void => {
      const rect = el.getBoundingClientRect()
      setLayout(readLayout(baseLayout, rect.width, isInsideDialog(el), lightContent))
    }

    apply()

    const ro = new ResizeObserver(() => {
      apply()
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
    }
  }, [baseLayout, lightContent])

  return layout
}
