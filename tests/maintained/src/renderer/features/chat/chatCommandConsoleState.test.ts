import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  type ChatCommandConsoleEntry,
  ChatCommandConsoleStateStore,
} from '../../../../../../apps/desktop/src/renderer/src/features/chat/surfaces/ChatCommandConsoleState'

function createRunningEntry(runId: string, command: string): ChatCommandConsoleEntry {
  return {
    id: `human:${runId}`,
    source: 'human',
    block: {
      type: 'tool-call',
      toolCallId: runId,
      toolName: 'run_command',
      args: { command },
      isRunning: true,
      startedAt: 1,
    },
    result: null,
    backgroundProcess: null,
    runningBackgroundTask: null,
    command,
    cwd: '/project',
    isRunning: true,
    stdout: '',
    stderr: '',
  }
}

void describe('chat command console state', () => {
  void test('keeps command state across window subscriber teardown', () => {
    const store = new ChatCommandConsoleStateStore(100)
    let notifications = 0
    const unsubscribe = store.subscribe(() => {
      notifications += 1
    })

    assert.equal(store.begin('session-a', 'run-a', createRunningEntry('run-a', 'bun test')), true)
    store.appendOutput({ runId: 'run-a', stream: 'stdout', chunk: 'first\n' })
    unsubscribe()

    // 模拟原生窗口关闭：没有 UI subscriber 时输出仍进入会话级状态。
    store.appendOutput({ runId: 'run-a', stream: 'stderr', chunk: 'warning\n' })
    const reopened = store.getSessionState('session-a')
    assert.equal(reopened.runningRunId, 'run-a')
    assert.equal(reopened.entries[0]?.stdout, 'first\n')
    assert.equal(reopened.entries[0]?.stderr, 'warning\n')
    assert.equal(notifications, 2)
  })

  void test('isolates sessions and settles only the owning command', () => {
    const store = new ChatCommandConsoleStateStore(100)
    assert.equal(store.begin('session-a', 'run-a', createRunningEntry('run-a', 'one')), true)
    assert.equal(store.begin('session-a', 'run-b', createRunningEntry('run-b', 'two')), false)
    assert.equal(store.begin('session-b', 'run-b', createRunningEntry('run-b', 'two')), true)

    store.settle('session-a', 'run-a', (entry) => ({ ...entry, isRunning: false }))

    assert.equal(store.getSessionState('session-a').runningRunId, null)
    assert.equal(store.getSessionState('session-a').entries[0]?.isRunning, false)
    assert.equal(store.getSessionState('session-b').runningRunId, 'run-b')
    assert.equal(store.getSessionState('session-b').entries[0]?.isRunning, true)
  })
})
