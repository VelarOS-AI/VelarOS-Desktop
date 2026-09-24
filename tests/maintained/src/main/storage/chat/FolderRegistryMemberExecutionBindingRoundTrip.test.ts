// 用途：锁死成员级执行体绑定（memberExecutionBindings）的落盘往返。
// 归一化器是白名单式的——只写回显式列出的字段。这个字段一旦漏列，每存一次盘就被抹一次，
// 而四条链全是「静默降级」：主进程路由回落 Solo、新绑定的 workspaceRoot 安全校验数组恒空、
// 关门清场名单漏成员留下僵尸会话。没有一个消费者会因为字段缺失而尖叫，所以只能由本测试尖叫。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'

import { ChatFolderRegistryStore } from '../../../../../../src/main/platform/application/state/ChatFolderRegistryStore'

/** 一个 folder 里外部引擎成员与 Solo 成员并列 —— 绑定下沉到成员之后的主路径形状。 */
function buildSnapshot(workspaceRoot: string): ChatFolderRegistrySnapshot {
  return {
    version: 1,
    activeFolderId: 'mixed-folder',
    updatedAt: 1,
    folders: [
      {
        id: 'mixed-folder',
        title: 'Mixed folder',
        titleManuallyEdited: false,
        isPinned: false,
        sidebarOrder: null,
        archivedAt: null,
        archivedMembers: [],
        memberExecutionBindings: [
          {
            memberSessionId: 'engine-member',
            kind: 'engine',
            engineId: 'claude-code',
            workspaceRoot,
          },
        ],
        createdAt: 1,
        updatedAt: 1,
        memberSessionIds: ['engine-member', 'solo-member'],
        activeMemberSessionId: 'engine-member',
      },
    ],
  }
}

describe('成员级执行体绑定的落盘往返', () => {
  test('save → load → resolveExecutionBinding 原样存活', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-registry-'))
    const registryPath = join(directory, 'folders.json')
    const workspaceRoot = join(directory, 'engine-project')
    await mkdir(workspaceRoot)
    const store = new ChatFolderRegistryStore(() => registryPath)

    try {
      await store.save(buildSnapshot(workspaceRoot))

      const snapshot = await store.load()
      assert.ok(snapshot, 'folders.json 必须能读回')
      const folder = snapshot.folders[0]
      assert.ok(folder)
      assert.deepEqual(
        folder.memberExecutionBindings,
        [
          {
            memberSessionId: 'engine-member',
            kind: 'engine',
            engineId: 'claude-code',
            workspaceRoot,
          },
        ],
        '成员级绑定被落盘归一化抹掉了'
      )

      // 主进程路由与 renderer 读同一条解析投影：字段缺失时它会回落 folder 级或 null，
      // 结果就是「界面显示归 Claude，主进程路由给 Velar」。
      assert.deepEqual(await store.resolveExecutionBinding('engine-member'), {
        kind: 'engine',
        engineId: 'claude-code',
        workspaceRoot,
      })
      assert.equal(await store.resolveExecutionBinding('solo-member'), null)

      // 关门清场名单同样只能从这个字段枚举，少算一个成员就留下一条「执行中」僵尸。
      assert.deepEqual(await store.listEngineMemberSessionIds(), ['engine-member'])
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  test('新成员绑定的 workspaceRoot 安全校验真的会跑', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-registry-'))
    const registryPath = join(directory, 'folders.json')
    const store = new ChatFolderRegistryStore(() => registryPath)

    try {
      // 指向不存在的目录：这条校验此前因为归一化后的数组恒空而从未触发过。
      await assert.rejects(() => store.save(buildSnapshot(join(directory, 'missing-project'))))
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  test('非法成员绑定 fail-closed，不降级成「没有绑定」', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-registry-'))
    const registryPath = join(directory, 'folders.json')
    const store = new ChatFolderRegistryStore(() => registryPath)

    try {
      const snapshot = buildSnapshot('relative/not-absolute')
      await assert.rejects(() => store.save(snapshot))
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })
})
