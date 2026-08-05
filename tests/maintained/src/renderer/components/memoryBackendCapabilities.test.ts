// 用途：锁住「设置页不把窄端口动词原样打给用户」这条 2026-08-05 裁决。
//
// 回潮的样子很具体：有人图省事把 `store.active.verbs.join(' · ')` 塞回界面，用户于是在设置页
// 读到「动词 capture · recall · inspect · erase」——一个让人合理认为「记忆可以删」的字符串，
// 而实际上没有任何路径能物理删除一条记忆。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { describeMemoryBackendCapabilities } from '../../../../../apps/desktop/src/renderer/src/components/settings/sections/memoryBackendCapabilities.pure'

void describe('memory backend capability projection', () => {
  void test('文件后端（四必备）只展示召回与归档', () => {
    assert.deepEqual(
      describeMemoryBackendCapabilities(['capture', 'recall', 'inspect', 'archive']),
      ['recall', 'archive']
    )
  })

  void test('树后端额外展示后台整理与按会话排除', () => {
    assert.deepEqual(
      describeMemoryBackendCapabilities([
        'capture',
        'recall',
        'inspect',
        'archive',
        'dream',
        'govern',
      ]),
      ['recall', 'archive', 'consolidate', 'govern']
    )
  })

  void test('capture / inspect 不投影——那是任何记忆后端的入场券，说了等于没说', () => {
    assert.deepEqual(describeMemoryBackendCapabilities(['capture', 'inspect']), [])
  })

  void test('展示顺序与动词声明顺序无关（界面不该因后端书写顺序而抖）', () => {
    assert.deepEqual(
      describeMemoryBackendCapabilities(['govern', 'archive', 'dream', 'recall']),
      ['recall', 'archive', 'consolidate', 'govern']
    )
  })

  void test('未知动词被忽略，不会渗到界面上', () => {
    assert.deepEqual(describeMemoryBackendCapabilities(['recall', 'erase', 'teleport']), ['recall'])
  })
})
