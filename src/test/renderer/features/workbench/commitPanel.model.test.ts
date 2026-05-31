/**
 * @test-meta
 * title: 面板视图模型
 * summary: 渲染层 · 功能视图模型：面板的界面状态推导与纯逻辑分支。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildCommitPanelGroups,
  commitPanelStatusTitle,
  deriveCommitPanelGitPaths,
  deriveCommitPanelSelectedItem,
  deriveRollbackTargetItems,
  deriveSelectedCommitItems,
  deriveVisibleCommitPanelItems,
  isCommitPanelEditableKeyboardTarget,
  partitionCommitPanelChangeItems,
  pruneCommitPanelSelectedPaths,
  resolveRelativeCommitPanelPath,
} from '../../../../renderer/src/features/workbench/models/git/commitPanel.model'
import type { WorkbenchGitChangeItem } from '../../../../renderer/src/features/workbench/models/git/workbenchGitModel'

function change(
  partial: Pick<WorkbenchGitChangeItem, 'path' | 'group'> &
    Partial<Omit<WorkbenchGitChangeItem, 'path' | 'group'>>
): WorkbenchGitChangeItem {
  const fileName =
    partial.fileName ?? partial.path.split('/').findLast(Boolean) ?? partial.path
  const item: WorkbenchGitChangeItem = {
    path: partial.path,
    indexStatus: partial.indexStatus ?? ' ',
    workTreeStatus: partial.workTreeStatus ?? 'M',
    fileName,
    group: partial.group,
    statusCode: partial.statusCode ?? 'M',
  }
  if (partial.originalPath) {
    item.originalPath = partial.originalPath
  }
  return item
}

test('partitionCommitPanelChangeItems splits untracked vs tracked', () => {
  const items = [
    change({ path: 'a.ts', group: 'staged' }),
    change({ path: 'b.ts', group: 'untracked' }),
    change({ path: 'c.ts', group: 'unstaged' }),
  ]
  assert.deepEqual(partitionCommitPanelChangeItems(items), {
    tracked: [items[0], items[2]],
    untracked: [items[1]],
  })
})

test('buildCommitPanelGroups drops empty sections and preserves order', () => {
  assert.deepEqual(buildCommitPanelGroups([change({ path: 'u.txt', group: 'untracked' })]), [
    { id: 'untracked', items: [change({ path: 'u.txt', group: 'untracked' })] },
  ])
  const tracked = change({ path: 't.ts', group: 'staged' })
  const untracked = change({ path: 'u.txt', group: 'untracked' })
  assert.deepEqual(buildCommitPanelGroups([tracked, untracked]), [
    { id: 'changed', items: [tracked] },
    { id: 'untracked', items: [untracked] },
  ])
})

test('deriveCommitPanelSelectedItem prefers explicit selection then file path then first', () => {
  const a = change({ path: 'a', group: 'staged' })
  const b = change({ path: 'b', group: 'staged' })
  const c = change({ path: 'c', group: 'untracked' })
  const items = [a, b, c]
  assert.equal(deriveCommitPanelSelectedItem(items, 'b', null), b)
  assert.equal(deriveCommitPanelSelectedItem(items, null, 'c'), c)
  assert.equal(deriveCommitPanelSelectedItem(items, 'missing', 'also'), a)
  assert.equal(deriveCommitPanelSelectedItem(items, null, null), a)
})

test('commitPanelStatusTitle concatenates statuses and path', () => {
  assert.equal(
    commitPanelStatusTitle(
      change({ path: 'x/y.ts', group: 'staged', indexStatus: 'M', workTreeStatus: ' ' })
    ),
    'M  x/y.ts'
  )
  assert.equal(
    commitPanelStatusTitle(
      change({
        path: 'x/new.ts',
        originalPath: 'x/old.ts',
        group: 'staged',
        indexStatus: 'R',
        workTreeStatus: 'M',
      })
    ),
    'RM x/old.ts -> x/new.ts'
  )
})

test('deriveRollbackTargetItems uses selection set when non-empty', () => {
  const a = change({ path: 'a', group: 'staged' })
  const b = change({ path: 'b', group: 'staged' })
  const items = [a, b]
  assert.deepEqual(deriveRollbackTargetItems(items, new Set(['b']), a), [b])
  assert.deepEqual(deriveRollbackTargetItems(items, new Set(), a), [a])
  assert.deepEqual(deriveRollbackTargetItems(items, new Set(), null), [])
})

test('deriveSelectedCommitItems filters by path set', () => {
  const a = change({ path: 'a', group: 'staged' })
  const b = change({ path: 'b', group: 'staged' })
  assert.deepEqual(deriveSelectedCommitItems([a, b], new Set(['b'])), [b])
})

test('deriveCommitPanelGitPaths includes original rename paths', () => {
  assert.deepEqual(
    deriveCommitPanelGitPaths([
      change({ path: 'src/new.ts', originalPath: 'src/old.ts', group: 'staged' }),
    ]),
    ['src/old.ts', 'src/new.ts']
  )
})

test('deriveVisibleCommitPanelItems respects expanded groups', () => {
  const a = change({ path: 'a', group: 'staged' })
  const u = change({ path: 'u', group: 'untracked' })
  const groups = [
    { id: 'changed' as const, items: [a] },
    { id: 'untracked' as const, items: [u] },
  ]
  assert.deepEqual(deriveVisibleCommitPanelItems(groups, new Set(['changed'])), [a])
  assert.deepEqual(deriveVisibleCommitPanelItems(groups, new Set(['changed', 'untracked'])), [a, u])
})

test('pruneCommitPanelSelectedPaths removes stale paths', () => {
  const items = [change({ path: 'keep', group: 'staged' })]
  const current = new Set(['keep', 'gone'])
  const next = pruneCommitPanelSelectedPaths(current, items)
  assert.deepEqual([...next].sort(), ['keep'])

  const unchanged = new Set(['keep'])
  assert.equal(pruneCommitPanelSelectedPaths(unchanged, items), unchanged)

  const empty = new Set<string>()
  assert.equal(pruneCommitPanelSelectedPaths(empty, items), empty)
})

test('resolveRelativeCommitPanelPath wraps and moves by offset', () => {
  const a = change({ path: 'a', group: 'staged' })
  const b = change({ path: 'b', group: 'staged' })
  const visible = [a, b]
  assert.equal(resolveRelativeCommitPanelPath(visible, null, 1), 'a')
  assert.equal(resolveRelativeCommitPanelPath(visible, null, -1), 'b')
  assert.equal(resolveRelativeCommitPanelPath(visible, a, 1), 'b')
  assert.equal(resolveRelativeCommitPanelPath(visible, b, -1), 'a')
  assert.equal(resolveRelativeCommitPanelPath(visible, a, 0), 'a')
})

test('isCommitPanelEditableKeyboardTarget matches input-like tags', () => {
  assert.equal(isCommitPanelEditableKeyboardTarget('TEXTAREA', false), true)
  assert.equal(isCommitPanelEditableKeyboardTarget('DIV', true), true)
  assert.equal(isCommitPanelEditableKeyboardTarget('DIV', false), false)
})
