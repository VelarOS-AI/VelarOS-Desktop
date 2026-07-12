import { describe, expect, test } from 'bun:test'

import { resolveSidebarFolderAddMenuPosition } from '../../../src/renderer/src/components/shell/sidebar/sidebarFolderAddMenuPosition.pure'

describe('sidebar folder add menu position', () => {
  test('places the menu outside the sidebar instead of over the session action column', () => {
    expect(
      resolveSidebarFolderAddMenuPosition({
        anchorRect: { top: 313, left: 232, right: 256 },
        sidebarRect: { top: 0, left: 0, right: 286 },
        viewport: { width: 1440, height: 900 },
      })
    ).toEqual({ top: 313, left: 294 })
  })

  test('keeps the full menu inside the viewport near the bottom edge', () => {
    expect(
      resolveSidebarFolderAddMenuPosition({
        anchorRect: { top: 780, left: 232, right: 256 },
        sidebarRect: { top: 0, left: 0, right: 286 },
        viewport: { width: 1440, height: 800 },
      })
    ).toEqual({ top: 658, left: 294 })
  })

  test('falls back to the opposite side when the sidebar is close to the right viewport edge', () => {
    expect(
      resolveSidebarFolderAddMenuPosition({
        anchorRect: { top: 120, left: 732, right: 756 },
        sidebarRect: { top: 0, left: 500, right: 786 },
        viewport: { width: 820, height: 800 },
      })
    ).toEqual({ top: 120, left: 454 })
  })
})
