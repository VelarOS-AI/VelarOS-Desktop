/**
 * @test-meta
 * title: Workbench 工程列表持久化
 * summary: 渲染层 · Workbench：验证工作台工程列表读写时按归一化根路径去重。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  readWorkbenchProjects,
  saveWorkbenchProjects,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'

const WorkbenchProjectsStorageKey = 'velaros.workbench.projects.v1'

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

function makeProject(id: string, rootPath: string, lastOpenedAt: Nullable<number>): WorkbenchProject {
  return {
    id,
    name: rootPath.split('/').at(-1) || rootPath,
    rootPath,
    createdAt: 100,
    lastOpenedAt,
    pinned: false,
  }
}

test('saveWorkbenchProjects writes one normalized record per root path', () => {
  const storage = new MemoryStorage()
  const first = makeProject('project-first', '/repo/demo/', null)
  const duplicate = makeProject('project-duplicate', '/repo/demo', 300)
  const other = makeProject('project-other', '/repo/other', 200)

  saveWorkbenchProjects([first, duplicate, other], storage)

  const raw = JSON.parse(storage.getItem(WorkbenchProjectsStorageKey) ?? '[]') as WorkbenchProject[]
  assert.equal(raw.length, 2)
  assert.equal(raw[0]?.id, 'project-first')
  assert.equal(raw[0]?.rootPath, '/repo/demo')
  assert.equal(raw[1]?.id, 'project-other')

  const persisted = readWorkbenchProjects(storage)
  assert.deepEqual(
    persisted.map((project) => project.rootPath),
    ['/repo/demo', '/repo/other']
  )
})
