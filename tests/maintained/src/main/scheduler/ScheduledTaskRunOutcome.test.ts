import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveScheduledTaskRunOutcome } from '../../../../../apps/desktop/src/main/scheduler/ScheduledTaskRunOutcome'

void describe('scheduled task run outcome', () => {
  void test('accepts only the unattended success acknowledgement', () => {
    assert.deepEqual(resolveScheduledTaskRunOutcome([{ kind: 'text', text: '完成。' }]), {
      status: 'success',
    })
    assert.deepEqual(resolveScheduledTaskRunOutcome([{ kind: 'text', text: '完成' }]), {
      status: 'success',
    })
  })

  void test('does not turn a model-declared blocker into success', () => {
    const outcome = resolveScheduledTaskRunOutcome([
      {
        kind: 'text',
        text: '当前工具白名单中无文件系统写入能力，无法执行。',
      },
    ])

    assert.equal(outcome.status, 'failed')
    assert.match(outcome.detail ?? '', /无文件系统写入能力/u)
  })

  void test('fails closed when the agent produces no terminal text', () => {
    assert.deepEqual(resolveScheduledTaskRunOutcome([]), {
      status: 'failed',
      detail: '定时任务 Agent 未返回明确的完成状态。',
    })
  })
})
