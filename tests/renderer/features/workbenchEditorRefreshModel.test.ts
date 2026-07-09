import { describe, expect, test } from 'bun:test'

import type { SystemWorkspaceFilesChangedEvent } from '@velaros/core/types'

import { getWorkbenchEditorFilesChangedRefreshDelayMs } from '../../../src/renderer/src/features/workbench/models/editor/workbenchEditorTabs'

function workspaceFilesChangedEvent(
  source: SystemWorkspaceFilesChangedEvent['source']
): SystemWorkspaceFilesChangedEvent {
  return {
    kind: 'velaros.systemWorkspaceFilesChanged',
    rootPath: '/workspace/project',
    paths: ['src.ts'],
    sessionIds: ['session-1'],
    source,
    changedAt: 123,
  }
}

describe('workbench editor file refresh model', () => {
  test('refreshes workspace transaction changes without the filesystem watcher debounce', () => {
    expect(
      getWorkbenchEditorFilesChangedRefreshDelayMs(
        workspaceFilesChangedEvent('file-change-transaction')
      )
    ).toBe(0)
  })

  test('keeps the debounce for filesystem watcher changes', () => {
    expect(
      getWorkbenchEditorFilesChangedRefreshDelayMs(workspaceFilesChangedEvent('filesystem-watch'))
    ).toBe(800)
  })
})
