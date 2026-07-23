import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveSidebarFolderAddMenuPosition } from '../../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/sidebarFolderAddMenuPosition.pure'

void describe('resolveSidebarFolderAddMenuPosition', () => {
  void test('centers the workspace menu below the folder plus button', () => {
    assert.deepEqual(
      resolveSidebarFolderAddMenuPosition({
        anchorRect: { top: 100, bottom: 120, left: 200, right: 220 },
        viewport: { width: 800, height: 600 },
      }),
      { top: 128, left: 191 }
    )
  })

  void test('keeps the menu visible at the right edge', () => {
    assert.deepEqual(
      resolveSidebarFolderAddMenuPosition({
        anchorRect: { top: 100, bottom: 120, left: 780, right: 800 },
        viewport: { width: 800, height: 600 },
      }),
      { top: 128, left: 754 }
    )
  })

  void test('flips the menu above the button when the viewport has no room below', () => {
    assert.deepEqual(
      resolveSidebarFolderAddMenuPosition({
        anchorRect: { top: 560, bottom: 580, left: 200, right: 220 },
        viewport: { width: 800, height: 600 },
      }),
      { top: 450, left: 191 }
    )
  })
})
