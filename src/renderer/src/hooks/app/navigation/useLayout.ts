import { useBoolean } from 'ahooks'

import type { LayoutState } from '@/utils/app/layout.utils'

export function useLayout(): LayoutState {
  const [sidebarCollapsed, { toggle: toggleSidebar }] = useBoolean(false)

  return { sidebarCollapsed, toggleSidebar }
}
