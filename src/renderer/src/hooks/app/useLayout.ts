import useBoolean from 'ahooks/lib/useBoolean'
import type { LayoutState } from '@/utils/layout.utils'

export function useLayout(): LayoutState {
  const [sidebarCollapsed, { set: setSidebarCollapsed, toggle: toggleSidebar }] =
    useBoolean(false)

  return { sidebarCollapsed, setSidebarCollapsed, toggleSidebar }
}
