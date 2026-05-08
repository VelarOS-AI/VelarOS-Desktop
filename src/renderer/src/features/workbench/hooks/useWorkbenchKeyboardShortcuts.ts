import { useEffect } from 'react'
import type { WorkbenchBottomTool } from '@/features/workbench/components/terminal/WorkbenchCommandPanel'
import type { WorkbenchRightToolWindow } from '@/features/workbench/components/chrome/WorkbenchRightToolStrip'
import { getWorkbenchKeyboardShortcut } from '@/features/workbench/models/layout/workbenchKeyboardShortcuts'

interface UseWorkbenchKeyboardShortcutsOptions {
  activeRightTool: WorkbenchRightToolWindow | null
  enabled: boolean
  isQuickOpenOpen: boolean
  onCloseRightTool: () => void
  onOpenBottomTool: (tool: WorkbenchBottomTool) => void
  onOpenQuickOpen: () => void
  onRunLastCommand: () => Promise<unknown>
  onSaveAll: () => Promise<unknown>
  onSaveCurrent: () => Promise<unknown>
  onToggleRightTool: (tool: WorkbenchRightToolWindow) => void
}

export function useWorkbenchKeyboardShortcuts({
  activeRightTool,
  enabled,
  isQuickOpenOpen,
  onCloseRightTool,
  onOpenBottomTool,
  onOpenQuickOpen,
  onRunLastCommand,
  onSaveAll,
  onSaveCurrent,
  onToggleRightTool,
}: UseWorkbenchKeyboardShortcutsOptions): void {
  useEffect(() => {
    if (!enabled) {
      return
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      const action = getWorkbenchKeyboardShortcut(event)
      if (!action) {
        return
      }

      event.preventDefault()

      if (action === 'close-right-tool') {
        if (!isQuickOpenOpen && activeRightTool) {
          onCloseRightTool()
        }
        return
      }

      if (action === 'quick-open') {
        onOpenQuickOpen()
        return
      }

      if (action === 'save-current') {
        void onSaveCurrent()
        return
      }

      if (action === 'save-all') {
        void onSaveAll()
        return
      }

      if (action === 'toggle-outline') {
        onToggleRightTool('outline')
        return
      }

      if (action === 'toggle-problems') {
        onToggleRightTool('problems')
        return
      }

      if (action === 'toggle-changes') {
        onOpenBottomTool('git')
        return
      }

      if (action === 'toggle-actions') {
        onToggleRightTool('actions')
        return
      }

      if (action === 'run-last-command') {
        void onRunLastCommand()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    activeRightTool,
    enabled,
    isQuickOpenOpen,
    onCloseRightTool,
    onOpenBottomTool,
    onOpenQuickOpen,
    onRunLastCommand,
    onSaveAll,
    onSaveCurrent,
    onToggleRightTool,
  ])
}
