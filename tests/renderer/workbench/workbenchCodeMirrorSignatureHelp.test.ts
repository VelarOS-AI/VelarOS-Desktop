import { describe, expect, test } from 'bun:test'

import { hasWorkbenchPointerSelection } from '../../../src/renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguageFeatures'

describe('Workbench CodeMirror signature help', () => {
  test('recognizes pointer selections so clicking an argument position does not open signature help', () => {
    const pointerTransaction = {
      isUserEvent: (event: string) => event === 'select.pointer',
    }

    expect(hasWorkbenchPointerSelection([pointerTransaction])).toBeTrue()
  })

  test('keeps keyboard selections and typing eligible for signature help', () => {
    const keyboardTransaction = {
      isUserEvent: () => false,
    }

    expect(hasWorkbenchPointerSelection([keyboardTransaction])).toBeFalse()
  })
})
