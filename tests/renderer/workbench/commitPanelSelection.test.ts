import '../../setup/bunExtensions'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import {
  deriveCommitPanelContextItems,
  deriveCommitPanelGroupContextItems,
  resolveCommitPanelContextMenuCapabilities,
  resolveCommitPanelSelection,
} from '../../../src/renderer/src/features/workbench/models/git/commitPanel.model'
import type { WorkbenchGitChangeItem } from '../../../src/renderer/src/features/workbench/models/git/workbenchGitModel'

function change(path: string): WorkbenchGitChangeItem {
  return {
    path,
    indexStatus: ' ',
    workTreeStatus: 'M',
    fileName: path.split('/').at(-1) ?? path,
    group: 'unstaged',
    statusCode: 'M',
  }
}

const items = [change('a.ts'), change('b.ts'), change('c.ts'), change('d.ts')]

describe('Commit panel selection', () => {
  test('supports single, toggle, and contiguous range selection', () => {
    const single = resolveCommitPanelSelection(items, new Set(), null, 'b.ts')
    expect([...single.paths]).toEqual(['b.ts'])

    const toggled = resolveCommitPanelSelection(items, single.paths, single.anchorPath, 'd.ts', {
      toggle: true,
    })
    expect([...toggled.paths]).toEqual(['b.ts', 'd.ts'])

    const range = resolveCommitPanelSelection(items, toggled.paths, 'b.ts', 'd.ts', {
      range: true,
    })
    expect([...range.paths]).toEqual(['b.ts', 'c.ts', 'd.ts'])
  })

  test('preserves a multi-selection when opening its context menu', () => {
    const selected = new Set(['a.ts', 'c.ts'])
    expect(
      deriveCommitPanelContextItems(items, selected, items[2]).map((item) => item.path)
    ).toEqual(['a.ts', 'c.ts'])
    expect(
      deriveCommitPanelContextItems(items, selected, items[1]).map((item) => item.path)
    ).toEqual(['b.ts'])
  })

  test('applies a group menu to selected children or the whole group when none are selected', () => {
    expect(
      deriveCommitPanelGroupContextItems(items, new Set(['b.ts', 'd.ts'])).map((item) => item.path)
    ).toEqual(['b.ts', 'd.ts'])
    expect(deriveCommitPanelGroupContextItems(items, new Set()).map((item) => item.path)).toEqual([
      'a.ts',
      'b.ts',
      'c.ts',
      'd.ts',
    ])
  })

  test('hides single-file actions for groups and exposes Add to VCS for untracked targets', () => {
    expect(resolveCommitPanelContextMenuCapabilities('group', items)).toEqual({
      showSingleFileActions: false,
      showAddToVersionControl: false,
    })

    const untracked = { ...items[0], group: 'untracked' as const }
    expect(resolveCommitPanelContextMenuCapabilities('group', [untracked])).toEqual({
      showSingleFileActions: false,
      showAddToVersionControl: true,
    })
  })
})

describe('Workbench context menu integration', () => {
  test('uses one monochrome menu component for files and commit changes', () => {
    const root = resolve(import.meta.dir, '../../../src/renderer/src/features/workbench/components')
    const filePanel = readFileSync(resolve(root, 'files/FilePanel.tsx'), 'utf8')
    const commitChanges = readFileSync(resolve(root, 'git/CommitPanelChangeGroups.tsx'), 'utf8')
    const contextMenu = readFileSync(resolve(root, 'chrome/WorkbenchContextMenu.tsx'), 'utf8')
    const css = readFileSync(
      resolve(
        import.meta.dir,
        '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
      ),
      'utf8'
    )

    expect(filePanel).toContain('<WorkbenchContextMenu')
    expect(filePanel).toContain('compact')
    expect(filePanel).toContain("id: 'search-project'")
    expect(filePanel).toContain("id: 'refresh-project'")
    expect(filePanel).toContain("id: 'copy-relative-path'")
    expect(filePanel).toContain("id: 'copy-absolute-path'")
    expect(filePanel).toContain("id: 'local-history'")
    expect(filePanel).toContain("id: 'git-history'")
    expect(commitChanges).toContain('<WorkbenchContextMenu')
    expect(commitChanges).toContain("id: 'jump-to-source'")
    expect(commitChanges).toContain("id: 'rollback'")
    expect(commitChanges).toContain("id: 'show-diff'")
    expect(commitChanges).toContain("id: 'delete'")
    expect(commitChanges).toContain("id: 'add-to-version-control'")
    expect(commitChanges).toContain('openGroupContextMenu')
    expect(contextMenu).toContain('role="menuitem"')
    expect(contextMenu).toContain("data-compact={compact ? 'true' : undefined}")
    expect(css).toContain('.workbenchContextMenuIcon')
    expect(css).toContain(".workbenchContextMenu[data-compact='true']")
    expect(css).toContain('width: 184px')
    expect(css).not.toContain('.treeContextMenu')
  })
})
