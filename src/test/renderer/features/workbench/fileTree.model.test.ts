/**
 * @test-meta
 * title: 视图模型
 * summary: 渲染层 · 功能视图模型：本模块的界面状态推导与纯逻辑分支。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { WorkbenchDirectoryEntry } from '@velaros/core/types'

import {
  buildTreeNodes,
  createOpenState,
  getDefaultCreateName,
} from '@/features/workbench/models/files/fileTree.model'
import { ROOT_PATH } from '@/features/workbench/models/shared/workbenchUtils'

function entry(partial: Omit<WorkbenchDirectoryEntry, 'size' | 'modifiedAt'>): WorkbenchDirectoryEntry {
  return {
    size: null,
    modifiedAt: null,
    ...partial,
  }
}

test('buildTreeNodes nests directory children from childrenByPath', () => {
  const folder = entry({
    name: 'src',
    path: 'src',
    type: 'directory',
    hasChildren: true,
  })
  const rootFile = entry({
    name: 'readme.md',
    path: 'readme.md',
    type: 'file',
    hasChildren: false,
  })
  const nestedFile = entry({
    name: 'app.ts',
    path: 'src/app.ts',
    type: 'file',
    hasChildren: false,
  })
  const childrenByPath = new Map<string, WorkbenchDirectoryEntry[]>([
    ['src', [nestedFile]],
  ])

  const nodes = buildTreeNodes([folder, rootFile], childrenByPath)

  assert.equal(nodes.length, 2)
  assert.equal(nodes[0]?.id, 'src')
  assert.equal(nodes[0]?.children?.length, 1)
  assert.equal(nodes[0]?.children?.[0]?.id, 'src/app.ts')
  assert.equal(nodes[1]?.children, undefined)
})

test('createOpenState mirrors expanded path set', () => {
  assert.deepEqual(createOpenState(new Set(['a', 'b'])), { a: true, b: true })
  assert.deepEqual(createOpenState(new Set()), {})
})

test('getDefaultCreateName picks first free file and folder names', () => {
  const empty = new Map<string, WorkbenchDirectoryEntry[]>()
  assert.equal(getDefaultCreateName('file', null, empty), 'untitled.txt')
  assert.equal(getDefaultCreateName('directory', null, empty), 'new-folder')

  const withUntitled = new Map<string, WorkbenchDirectoryEntry[]>([
    [
      ROOT_PATH,
      [
        entry({
          name: 'untitled.txt',
          path: 'untitled.txt',
          type: 'file',
          hasChildren: false,
        }),
      ],
    ],
  ])
  assert.equal(getDefaultCreateName('file', null, withUntitled), 'untitled-2.txt')

  const withFolder = new Map<string, WorkbenchDirectoryEntry[]>([
    [
      ROOT_PATH,
      [
        entry({
          name: 'new-folder',
          path: 'new-folder',
          type: 'directory',
          hasChildren: false,
        }),
      ],
    ],
  ])
  assert.equal(getDefaultCreateName('directory', null, withFolder), 'new-folder-2')
})

test('getDefaultCreateName uses timestamp after exhausting numbered suffixes', () => {
  const siblingNames = Array.from({ length: 999 }, (_, index) => {
    const suffix = index === 0 ? '' : `-${index + 1}`
    const name = `untitled${suffix}.txt`
    return entry({
      name,
      path: name,
      type: 'file',
      hasChildren: false,
    })
  })
  const map = new Map<string, WorkbenchDirectoryEntry[]>([[ROOT_PATH, siblingNames]])
  const originalNow = Date.now
  Date.now = (): number => 12_345
  try {
    assert.equal(getDefaultCreateName('file', null, map), 'untitled-12345.txt')
  } finally {
    Date.now = originalNow
  }
})
