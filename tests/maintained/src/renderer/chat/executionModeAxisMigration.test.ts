// 用途：执行模式轴（2026-08-06 从 promptFeatures 拆出）在 Desktop 渲染层的迁移与往返断言。
//
// 拆轴前，「计划模式」是 `promptFeatures` 数组里的一个 id、「目标模式」是旁边一个布尔：
// 同一个概念两种形态，还与插件能力挤在一根轴上。于是任何只想改能力的写入（hook send 只传
// promptFeatures、能力目录归一剥除未登记 id）都会连模式一起改掉。
//
// 本电池锁三件事：
//  ① **存量会话读入即迁移**：磁盘上的 `promptFeatures:['plan']` / `goalMode:true` 折进
//     renderer 的两个模式布尔，能力轴被剥干净；
//  ② **落盘走规范形态**：序列化只写 `executionModes: ExecutionModeId[]`，不写 renderer 的
//     `planMode` 布尔（磁盘是跨版本契约面，那里只该有一种形状）；
//  ③ **往返幂等**：restore → serialize → restore 逐字相同，反复开关会话不会把模式丢掉或复活。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { StoredChatSession } from '../../../../../apps/desktop/src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

function storedSession(overrides: Partial<StoredChatSession>): StoredChatSession {
  return {
    id: 'session-mode-axis',
    folderId: 'folder-mode-axis',
    title: '模式轴迁移',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    space: 'system',
    messages: [],
    ...overrides,
  } as StoredChatSession
}

void describe('存量会话的执行模式读入即迁移', () => {
  void test('旧形态的 plan 能力与 goalMode 布尔一起落到模式布尔上，能力轴只保留合法常开项', () => {
    const restored = restoreSessionFromDisk(
      storedSession({
        goalMode: true,
        promptFeatures: ['plan', 'html-artifact'],
      })
    )

    assert.equal(restored.planMode, true)
    assert.equal(restored.goalMode, true)
    assert.deepEqual(restored.promptFeatures, ['html-artifact', 'widget'])
  })

  void test('新形态直接读 executionModes，不依赖任何旧字段', () => {
    const restored = restoreSessionFromDisk(
      storedSession({ executionModes: ['plan'], promptFeatures: ['html-artifact'] })
    )

    assert.equal(restored.planMode, true)
    assert.equal(restored.goalMode, false)
  })

  void test('已退役 / 未登记的能力 id 仍按目录剥除，不因拆轴漏网', () => {
    const restored = restoreSessionFromDisk(
      storedSession({ promptFeatures: ['proposal', 'not-a-feature', 'html-artifact'] })
    )

    assert.deepEqual(restored.promptFeatures, ['html-artifact', 'widget'])
  })
})

void describe('落盘只写规范形态', () => {
  void test('序列化产出 executionModes，且不落 renderer 的 planMode 布尔', () => {
    const restored = restoreSessionFromDisk(
      storedSession({ goalMode: true, promptFeatures: ['plan'] })
    )
    const written = JSON.parse(serializeSessionForDisk(restored)) as Record<string, unknown>

    assert.deepEqual(written.executionModes, ['goal', 'plan'])
    assert.equal('planMode' in written, false)
    // goalMode 刻意仍在：降级回旧版本时它是唯一读得懂的模式信息，读入侧对两者取并集（幂等）。
    assert.equal(written.goalMode, true)
  })

  void test('restore → serialize → restore 往返幂等', () => {
    const first = restoreSessionFromDisk(storedSession({ promptFeatures: ['plan'] }))
    const second = restoreSessionFromDisk(
      JSON.parse(serializeSessionForDisk(first)) as StoredChatSession
    )

    assert.equal(second.planMode, first.planMode)
    assert.equal(second.goalMode, first.goalMode)
    assert.deepEqual(second.promptFeatures, first.promptFeatures)
  })
})
