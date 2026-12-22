import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useBoolean } from 'ahooks'

import type { LayoutState } from '@/utils/app/layout.utils'

// 预览并排需要工作台至少 800px，另留 288px 给完整侧栏。
const SidebarOverlayQuery = '(max-width: 900px)'
const PreviewOverlayQuery = '(max-width: 1087px)'

export function useLayout(previewOpen = false): LayoutState {
  const media = useMemo(
    () => window.matchMedia(previewOpen ? PreviewOverlayQuery : SidebarOverlayQuery),
    [previewOpen]
  )
  const narrow = useSyncExternalStore(
    useCallback(
      (update: () => void) => {
        media.addEventListener('change', update)
        return () => media.removeEventListener('change', update)
      },
      [media]
    ),
    () => media.matches
  )
  const [wideCollapsed, { toggle: toggleWide }] = useBoolean(false)
  const [overlayOpen, { toggle: toggleOverlay, setFalse: dismissSidebar }] = useBoolean(false)

  useEffect(() => {
    if (!narrow) dismissSidebar()
  }, [dismissSidebar, narrow])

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
    overlay: narrow,
    sidebarCollapsed: narrow ? !overlayOpen : wideCollapsed,
    toggleSidebar: narrow ? toggleOverlay : toggleWide,
    dismissSidebar,
  }
}
