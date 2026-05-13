import type { BottomTool } from '@/features/workbench/components/terminal/CommandPanel'
import type { RightToolWindow } from '@/features/workbench/components/chrome/RightToolStrip'
import { getWorkbenchKeyboardShortcut } from '@/features/workbench/models/layout/workbenchKeyboardShortcuts'
import { useEventListener, useMemoizedFn } from '@hooks/generic'

interface UseWorkbenchKeyboardShortcutsOptions {
  activeRightTool: RightToolWindow | null
  enabled: boolean
  isQuickOpenOpen: boolean
  onCloseRightTool: () => void
  onOpenBottomTool: (tool: BottomTool) => void
  onOpenQuickOpen: () => void
  onRunLastCommand: () => Promise<unknown>
  onSaveAll: () => Promise<unknown>
  onSaveCurrent: () => Promise<unknown>
  onToggleRightTool: (tool: RightToolWindow) => void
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
  const handleKeydown = useMemoizedFn((event: KeyboardEvent): void => {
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
      onOpenBottomTool('problems')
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
  })

  useEventListener('keydown', handleKeydown, { enable: enabled })
}
