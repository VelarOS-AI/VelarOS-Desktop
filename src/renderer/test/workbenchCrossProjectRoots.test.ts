import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveWorkbenchCrossProjectRoots } from '@/features/workbench/models/chat/workbenchCrossProjectRoots'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

function project(id: string, rootPath: string): WorkbenchProject {
  return {
    id,
    name: id,
    rootPath,
    createdAt: 1,
    lastOpenedAt: null,
    pinned: false,
  }
}

void describe('Workbench cross-project roots', () => {
  void test('keeps the active project first and registers every distinct Workbench project', () => {
    assert.deepEqual(
      resolveWorkbenchCrossProjectRoots('/repo/current/', [
        project('other', '/repo/other'),
        project('current-copy', '/repo/current'),
        project('empty', '  '),
      ]),
      ['/repo/current', '/repo/other']
    )
  })
})
