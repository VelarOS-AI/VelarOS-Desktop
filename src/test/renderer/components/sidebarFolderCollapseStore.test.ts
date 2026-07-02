/**
 * @test-meta
 * title: 侧边栏文件夹折叠状态存储
 * summary: 渲染层 · 侧边栏：文件夹折叠状态持久化到 localStorage，并清理异常值。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  readCollapsedSidebarFolderIds,
  saveCollapsedSidebarFolderIds,
} from '../../../renderer/src/components/shell/sidebar/sidebarFolderCollapseStore'

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  public get length(): number {
    return this.values.size
  }

  public clear(): void {
    this.values.clear()
  }

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public key(index: number): Nullable<string> {
    return Array.from(this.values.keys())[index] ?? null
  }

  public removeItem(key: string): void {
    this.values.delete(key)
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

test('sidebar folder collapsed ids persist in local storage', () => {
  const storage = new MemoryStorage()

  saveCollapsedSidebarFolderIds(['folder-a', 'folder-b'], storage)

  assert.deepEqual([...readCollapsedSidebarFolderIds(storage)].sort(), [
    'folder-a',
    'folder-b',
  ])
})

test('sidebar folder collapsed id storage normalizes invalid values', () => {
  const storage = new MemoryStorage()
  storage.setItem(
    'velaros.sidebar.session-folder-collapse.v1',
    JSON.stringify({
      version: 1,
      collapsedFolderIds: [' folder-a ', '', 'folder-a', 12, null, 'folder-b'],
      updatedAt: -10,
    })
  )

  assert.deepEqual([...readCollapsedSidebarFolderIds(storage)].sort(), [
    'folder-a',
    'folder-b',
  ])
})
