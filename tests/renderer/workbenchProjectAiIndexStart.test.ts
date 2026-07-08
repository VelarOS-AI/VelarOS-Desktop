import { readFileSync } from 'node:fs'

import { describe, expect, test } from 'bun:test'

describe('workbench project AI index start result handling', () => {
  test('does not replace the current file summary with the scheduled placeholder', () => {
    const source = readFileSync(
      'src/renderer/src/features/workbench/hooks/useWorkbenchProjectIndexController.ts',
      'utf8'
    )

    expect(source).toContain('if (!result.scheduled) {')
    expect(source).toContain('setProjectIndexResult(result.projectIndex)')
  })
})
