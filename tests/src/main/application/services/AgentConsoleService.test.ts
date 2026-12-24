import { expect, test } from 'bun:test'
import type { OperationContext } from '@velaros-ai/velaros/kernel'

import { createAgentConsoleModule } from '../../../../../src/main/application/services/AgentConsoleService'

test('命令台只使用调用会话和绑定的目录，拒绝参数覆盖', async () => {
  const controller = new AbortController()
  const calls: unknown[] = []
  const module = createAgentConsoleModule(
    {
      async startConsoleCommand(request) {
        calls.push(request)
        throw new Error('probe')
      },
      async listBackgroundTasks() {
        return []
      },
      async readConsoleOutput() {
        throw new Error('unexpected')
      },
      async terminateBackgroundTask() {
        throw new Error('unexpected')
      },
    },
    'parent',
    '/work'
  )
  const input = { command: 'build', sessionId: 'untrusted' }
  const call: OperationContext = {
    invocation: {
      id: 'call',
      sessionId: 'child',
      executionId: 'test',
      binding: module.binding,
      operation: 'start',
      input,
      inputFingerprint: 'test',
      requestFingerprint: 'test',
    },
    signal: controller.signal,
    attach: () => {},
    recordEffect: (effect) => calls.push(effect),
  }
  await expect(Promise.resolve(module.operations.start.run(input, call))).rejects.toThrow('probe')
  expect(calls).toEqual(['unknown', { sessionId: 'child', command: 'build', cwd: '/work' }])
})
