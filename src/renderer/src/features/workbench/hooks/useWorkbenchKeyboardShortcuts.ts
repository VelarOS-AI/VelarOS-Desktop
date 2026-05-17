import { useEventListener, useMemoizedFn } from '@hooks/generic'
import { type RightToolWindow } from '@/features/workbench/components/chrome/RightToolStrip'
import type { BottomTool } from '@/features/workbench/components/terminal/CommandPanel'
import {
  getWorkbenchKeyboardShortcut, type WorkbenchKeyboardShortcutMap, } from '@/features/workbench/models/layout/workbenchKeyboardShortcuts'

interface UseWorkbenchKeyboardShortcutsOptions {
  activeRightTool: Nullable<RightToolWindow>
  enabled: boolean
  isQuickOpenOpen: boolean
  keymap?: WorkbenchKeyboardShortcutMap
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
  keymap,
  onCloseRightTool,
  onOpenBottomTool,
  onOpenQuickOpen,
  onRunLastCommand,
  onSaveAll,
  onSaveCurrent,
  onToggleRightTool,
}: UseWorkbenchKeyboardShortcutsOptions): void {
  const handleKeydown = useMemoizedFn((event: KeyboardEvent): void => {
    const action = getWorkbenchKeyboardShortcut(event, keymap)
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
      onToggleRightTool('chat')
      return
    }

    if (action === 'run-last-command') {
      void onRunLastCommand()
    }
  })

  useEventListener('keydown', handleKeydown, { enable: enabled })
}
