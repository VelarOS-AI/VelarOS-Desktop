import { useState } from 'react'
import type { WorkbenchBottomTool } from '@/features/workbench/components/terminal/WorkbenchCommandPanel'
import type { WorkbenchRightToolWindow } from '@/features/workbench/components/chrome/WorkbenchRightToolStrip'

export type WorkbenchLeftTool = 'commit' | 'project'

export interface WorkbenchSurfaceState {
  activeBottomTool: WorkbenchBottomTool
  activeLeftTool: WorkbenchLeftTool
  activeRightTool: WorkbenchRightToolWindow | null
  isCommandPanelCollapsed: boolean
  isQuickOpenOpen: boolean
  isRightToolOpen: boolean
  closeQuickOpen: () => void
  closeRightTool: () => void
  openBottomTool: (tool: WorkbenchBottomTool) => void
  openQuickOpen: () => void
  setActiveLeftTool: (tool: WorkbenchLeftTool) => void
  setActiveBottomTool: (tool: WorkbenchBottomTool) => void
  toggleCommandPanelCollapsed: () => void
  toggleRightTool: (tool: WorkbenchRightToolWindow) => void
}

export function useWorkbenchSurfaceState(): WorkbenchSurfaceState {
  const [isQuickOpenOpen, setIsQuickOpenOpen] = useState(false)
  const [activeLeftTool, setActiveLeftTool] = useState<WorkbenchLeftTool>('project')
  const [activeRightTool, setActiveRightTool] = useState<WorkbenchRightToolWindow | null>(null)
  const [activeBottomTool, setActiveBottomToolState] = useState<WorkbenchBottomTool>('run')
  const [isCommandPanelCollapsed, setIsCommandPanelCollapsed] = useState(false)

  function openQuickOpen(): void {
    setIsQuickOpenOpen(true)
  }

  function closeQuickOpen(): void {
    setIsQuickOpenOpen(false)
  }

  function closeRightTool(): void {
    setActiveRightTool(null)
  }

  function toggleRightTool(tool: WorkbenchRightToolWindow): void {
    setActiveRightTool((currentTool) => (currentTool === tool ? null : tool))
  }

  function openBottomTool(tool: WorkbenchBottomTool): void {
    setActiveBottomToolState(tool)
    setIsCommandPanelCollapsed(false)
  }

  function setActiveBottomTool(tool: WorkbenchBottomTool): void {
    setActiveBottomToolState(tool)
    setIsCommandPanelCollapsed(false)
  }

  function toggleCommandPanelCollapsed(): void {
    setIsCommandPanelCollapsed((collapsed) => !collapsed)
  }

  return {
    activeBottomTool,
    activeLeftTool,
    activeRightTool,
    isCommandPanelCollapsed,
    isQuickOpenOpen,
    isRightToolOpen: activeRightTool !== null,
    closeQuickOpen,
    closeRightTool,
    openBottomTool,
    openQuickOpen,
    setActiveLeftTool,
    setActiveBottomTool,
    toggleCommandPanelCollapsed,
    toggleRightTool,
  }
}
