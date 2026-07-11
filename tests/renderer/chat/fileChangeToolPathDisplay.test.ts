import { describe, expect, test } from 'bun:test'

import { collectWorkspaceApplyPaths } from '../../../src/renderer/src/components/debug/toolRenders/fileChange/FileChangeToolRender'

describe('file change tool path display', () => {
  test('shows the result path returned by a completed system write', () => {
    expect(
      collectWorkspaceApplyPaths(
        {
          path: '/Users/mac/VelarLab/marathon-daily/today-summary.md',
          bytes: 128,
          created: true,
          changed: true,
        },
        null
      )
    ).toEqual(['/Users/mac/VelarLab/marathon-daily/today-summary.md'])
  })

  test('uses the requested path while the result is not available yet', () => {
    expect(
      collectWorkspaceApplyPaths(null, {
        path: '/Users/mac/VelarLab/marathon-daily/today-summary.md',
      })
    ).toEqual(['/Users/mac/VelarLab/marathon-daily/today-summary.md'])
  })

  test('keeps workspace transaction paths unique and ordered before argument fallbacks', () => {
    expect(
      collectWorkspaceApplyPaths(
        {
          changedFiles: ['src/a.ts', 'src/b.ts'],
          newRevisions: { 'src/a.ts': 'rev-a', 'src/b.ts': 'rev-b' },
        },
        { path: 'src/a.ts' }
      )
    ).toEqual(['src/a.ts', 'src/b.ts'])
  })
})
