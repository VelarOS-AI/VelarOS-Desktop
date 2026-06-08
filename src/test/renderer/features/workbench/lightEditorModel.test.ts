import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import {
  isWorkbenchEmbeddedLightTab,
  resolveLightEditorLanguagePath,
  resolveLightEditorSaveTarget,
} from '../../../../renderer/src/features/workbench/models/lightEditorModel'
import type { WorkbenchLightEditorTab } from '../../../../renderer/src/features/workbench/types/workbenchTypes'

describe('lightEditorModel', () => {
  test('resolveLightEditorLanguagePath prefers sourceLabel for standalone tabs', () => {
    const tab = {
      id: '/Users/dev/project/src/index.ts',
      projectRoot: '/Users/dev/project/src',
      path: 'index.ts',
      sourceLabel: '/Users/dev/project/src/index.ts',
      content: '',
      size: 0,
      modifiedAt: null,
      totalLines: 1,
      truncated: false,
    } satisfies WorkbenchLightEditorTab

    assert.equal(resolveLightEditorLanguagePath(tab), '/Users/dev/project/src/index.ts')
  })

  test('isWorkbenchEmbeddedLightTab detects workbench preview tabs', () => {
    const tab = {
      id: '/tmp/project\0src/index.ts',
      projectRoot: '/tmp/project',
      path: 'src/index.ts',
      content: '',
      size: 0,
      modifiedAt: null,
      totalLines: 1,
      truncated: false,
    } satisfies WorkbenchLightEditorTab

    assert.equal(isWorkbenchEmbeddedLightTab(tab), true)
    assert.deepEqual(resolveLightEditorSaveTarget(tab), {
      mode: 'workbench',
      projectRoot: '/tmp/project',
      path: 'src/index.ts',
    })
  })
})
