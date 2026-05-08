export type WorkbenchKeyboardShortcutAction =
  | 'close-right-tool'
  | 'quick-open'
  | 'run-last-command'
  | 'save-all'
  | 'save-current'
  | 'toggle-actions'
  | 'toggle-changes'
  | 'toggle-outline'
  | 'toggle-problems'

interface WorkbenchKeyboardEventLike {
  altKey: boolean
  ctrlKey: boolean
  key: string
  metaKey: boolean
  shiftKey: boolean
}

function isPrimaryModifier(event: WorkbenchKeyboardEventLike): boolean {
  return event.metaKey || event.ctrlKey
}

export function getWorkbenchKeyboardShortcut(
  event: WorkbenchKeyboardEventLike
): WorkbenchKeyboardShortcutAction | null {
  const key = event.key.toLowerCase()

  if (key === 'escape') {
    return 'close-right-tool'
  }

  if (!isPrimaryModifier(event)) {
    return null
  }

  if (key === 'p' && !event.altKey && !event.shiftKey) {
    return 'quick-open'
  }

  if (event.shiftKey && !event.altKey) {
    if (key === 'o') {
      return 'toggle-outline'
    }

    if (key === 'i') {
      return 'toggle-problems'
    }

    if (key === 'g') {
      return 'toggle-changes'
    }

    if (key === 'a') {
      return 'toggle-actions'
    }
  }

  if (key === 's' && !event.altKey) {
    return event.shiftKey ? 'save-all' : 'save-current'
  }

  if (key === 'enter' && !event.altKey && !event.shiftKey) {
    return 'run-last-command'
  }

  return null
}
