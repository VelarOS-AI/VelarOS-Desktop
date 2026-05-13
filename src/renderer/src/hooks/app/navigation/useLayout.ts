import type { LayoutState } from '@utils/app/layout.utils'
import { useBoolean } from '@hooks/generic'

export function useLayout(): LayoutState {
  const [sidebarCollapsed, { set: setSidebarCollapsed, toggle: toggleSidebar }] =
    useBoolean(false)

  return { sidebarCollapsed, setSidebarCollapsed, toggleSidebar }
}
