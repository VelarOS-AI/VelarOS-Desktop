import { useState } from 'react'

import type { RightToolWindow } from '@/features/workbench/components/chrome/RightToolStrip'
import type { BottomTool } from '@/features/workbench/components/terminal/CommandPanel'

export type WorkbenchLeftTool = 'ai-changes' | 'commit' | 'issues' | 'project'

export interface WorkbenchSurfaceState {
  activeBottomTool: BottomTool
  activeLeftTool: WorkbenchLeftTool
  activeRightTool: Nullable<RightToolWindow>
  isCommandPanelCollapsed: boolean
  isQuickOpenOpen: boolean
  isRightToolOpen: boolean
  collapseCommandPanel: () => void
  closeQuickOpen: () => void
  closeRightTool: () => void
  openBottomTool: (tool: BottomTool) => void
  openQuickOpen: () => void
  openRightTool: (tool: RightToolWindow) => void
  setActiveLeftTool: (tool: WorkbenchLeftTool) => void
  setActiveBottomTool: (tool: BottomTool) => void
  toggleCommandPanelCollapsed: () => void
  toggleRightTool: (tool: RightToolWindow) => void
}

export function useWorkbenchSurfaceState(): WorkbenchSurfaceState {
  const [isQuickOpenOpen, setIsQuickOpenOpen] = useState(false)
  const [activeLeftTool, setActiveLeftTool] = useState<WorkbenchLeftTool>('project')
  const [activeRightTool, setActiveRightTool] = useState<Nullable<RightToolWindow>>(null)
  const [activeBottomTool, setActiveBottomToolState] = useState<BottomTool>('run')
  const [isCommandPanelCollapsed, setIsCommandPanelCollapsed] = useState(true)

  function openQuickOpen(): void {
    setIsQuickOpenOpen(true)
  }

  function closeQuickOpen(): void {
    setIsQuickOpenOpen(false)
  }

  function closeRightTool(): void {
    setActiveRightTool(null)
  }

  function openRightTool(tool: RightToolWindow): void {
    setActiveRightTool(tool)
  }

  function toggleRightTool(tool: RightToolWindow): void {
    setActiveRightTool((currentTool) => (currentTool === tool ? null : tool))
  }

  function openBottomTool(tool: BottomTool): void {
    setActiveBottomToolState(tool)
    setIsCommandPanelCollapsed(false)
  }

  function setActiveBottomTool(tool: BottomTool): void {
    setActiveBottomToolState(tool)
    setIsCommandPanelCollapsed(false)
  }

  function toggleCommandPanelCollapsed(): void {
    setIsCommandPanelCollapsed((collapsed) => !collapsed)
  }

  function collapseCommandPanel(): void {
    setIsCommandPanelCollapsed(true)
  }

  return {
    activeBottomTool,
    activeLeftTool,
    activeRightTool,
    isCommandPanelCollapsed,
    isQuickOpenOpen,
    isRightToolOpen: isPresent(activeRightTool),
    collapseCommandPanel,
    closeQuickOpen,
    closeRightTool,
    openBottomTool,
    openQuickOpen,
    openRightTool,
    setActiveLeftTool,
    setActiveBottomTool,
    toggleCommandPanelCollapsed,
    toggleRightTool,
  }
}
