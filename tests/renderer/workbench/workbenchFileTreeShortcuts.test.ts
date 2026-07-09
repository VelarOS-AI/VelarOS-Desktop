import { describe, expect, test } from 'bun:test'

import { getWorkbenchFileTreeShortcutAction } from '../../../src/renderer/src/features/workbench/models/files/workbenchTreeMutation'

function key(
  value: string,
  modifiers: Partial<{
    altKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    shiftKey: boolean
  }> = {}
) {
  return {
    altKey: false,
    ctrlKey: false,
    key: value,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
  }
}

describe('workbench file tree shortcuts', () => {
  test('maps Delete to direct file tree deletion', () => {
    expect(getWorkbenchFileTreeShortcutAction(key('Delete'))).toBe('delete-selected')
  })

  test('maps the platform undo chord to delete restoration', () => {
    expect(getWorkbenchFileTreeShortcutAction(key('z', { metaKey: true }))).toBe('undo-delete')
    expect(getWorkbenchFileTreeShortcutAction(key('Z', { ctrlKey: true }))).toBe('undo-delete')
  })

  test('does not treat modified Delete or redo as file tree undo/delete shortcuts', () => {
    expect(getWorkbenchFileTreeShortcutAction(key('Delete', { shiftKey: true }))).toBeNull()
    expect(getWorkbenchFileTreeShortcutAction(key('z', { metaKey: true, shiftKey: true }))).toBeNull()
  })
})
