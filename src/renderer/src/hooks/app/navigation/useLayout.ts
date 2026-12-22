// 展开时遮盖正文的窄窗只临时打开侧栏，宽窗保留用户自己的折叠选择。
import { useEffect, useState } from 'react'
import { useBoolean } from 'ahooks'

import type { LayoutState } from '@/utils/app/layout.utils'

// 与 AppShell 从并排布局切换到覆盖布局的断点一致。
const SidebarOverlayQuery = '(max-width: 900px)'

export function useLayout(): LayoutState {
  const [media] = useState(() => window.matchMedia(SidebarOverlayQuery))
  const [narrow, setNarrow] = useState(media.matches)
  const [wideCollapsed, { toggle: toggleWide }] = useBoolean(false)
  const [overlayOpen, { toggle: toggleOverlay, setFalse: dismissSidebar }] = useBoolean(false)

  useEffect(() => {
    const update = (): void => {
      setNarrow(media.matches)
      dismissSidebar()
    }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [media, dismissSidebar])

  useEffect(() => {
    if (!overlayOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      dismissSidebar()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [overlayOpen, dismissSidebar])

  return {
    sidebarCollapsed: narrow ? !overlayOpen : wideCollapsed,
    toggleSidebar: narrow ? toggleOverlay : toggleWide,
    dismissSidebar,
  }
}
