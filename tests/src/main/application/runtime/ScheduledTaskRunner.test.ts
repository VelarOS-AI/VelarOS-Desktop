/** 定时提交使用主会话的双回执，准入后的取消必须等待会话释放。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ScheduledTaskWorkflow } from '@velaros/ipc'

import { WorkspaceRootService } from '@main/application/services/WorkspaceRootService'
import { runScheduledTask } from '../../../../../src/main/application/runtime/ScheduledTaskRunner'
import type {
  ConversationRunOutcome,
  SessionExecutionPort,
} from '../../../../../src/main/domain/types/ConversationTypes'

const workflow: ScheduledTaskWorkflow = {
  version: 2,
  sourceTrialRunId: 'previous',
  generatedAt: 1,
  summary: 'Review',
  steps: ['Read'],
  successCriteria: ['Owner confirmed'],
  blockedConditions: ['Missing owner'],
  outputContract: 'Report',
}
const task = {
  name: 'Review',
  prompt: 'Check the release',
  locale: 'en-US' as const,
  schedule: { frequency: 'daily' as const, start: '2030-01-01T09:00' },
  workflow,
}

void test('accepted scheduled runs forward cancellation, retain the workflow contract and detach listeners', async () => {
  const controller = new AbortController()
  const completed = Promise.withResolvers<void>()
  const cancelled = Promise.withResolvers<void>()
  let subscribed = false
  let message = ''
  const unexpected = async (): Promise<never> => assert.fail('Unexpected session operation')
  const port: SessionExecutionPort = {
    submit(request) {
      message = request.message.textBlocks.join('')
      assert.equal(request.locale, 'en-US')
      assert.equal(request.sessionId, 'scheduled-task:run')
      return { accepted: Promise.resolve(), completed: completed.promise }
    },
    async cancel() {
      cancelled.resolve()
      return { aborted: true }
    },
    status: unexpected,
    pending: unexpected,
    input: unexpected,
    guidance: unexpected,
    answer: unexpected,
  }
  const runtime = {
    resolve: () => port,
    subscribeRunOutcome(_listener: (outcome: ConversationRunOutcome) => void) {
      subscribed = true
      return () => {
        subscribed = false
      }
    },
  }
  const running = runScheduledTask(runtime, task, 'run', controller.signal, 'manual', {
    addRoot: () => assert.fail('unexpected project'),
  })
  await Promise.resolve()
  controller.abort()
  await cancelled.promise
  assert.equal(subscribed, true)
  completed.resolve()
  await assert.rejects(running, { name: 'AbortError' })
  assert.equal(subscribed, false)
  for (const text of ['Read', 'Owner confirmed', 'Missing owner', 'Report'])
    assert(message.includes(text))
})

void test('only the matching terminal outcome can complete a scheduled trial', async (t) => {
  const projectRoot = await mkdtemp(join(tmpdir(), 'scheduled-project-'))
  t.after(() => rm(projectRoot, { recursive: true, force: true }))
  const workspace = new WorkspaceRootService({
    directories: {
      sessionPath: (id) => join(projectRoot, 'sessions', id.replaceAll(':', '-')),
      scratchPath: () => join(projectRoot, 'scratch'),
      recentProjectsPath: join(projectRoot, 'recent.json'),
    },
  })
  t.after(() => workspace.close())
  let listener: (outcome: ConversationRunOutcome) => void
  const unexpected = async (): Promise<never> => assert.fail('Unexpected session operation')
  const result = await runScheduledTask(
    {
      resolve: (sessionId) => ({
        submit(request) {
          assert.deepEqual(
            workspace.getOverview(sessionId).projectRoots.map((entry) => entry.path),
            [projectRoot]
          )
          assert(!request.message.textBlocks.join('').includes('Missing owner'))
          const outcome = {
            messageId: null,
            sessionId,
            status: 'completed' as const,
            reason: null,
            answer: 'Done',
          }
          listener({ ...outcome, sessionId: 'another', answer: 'Foreign result' })
          listener(outcome)
          return { accepted: Promise.resolve(), completed: Promise.resolve() }
        },
        status: unexpected,
        pending: unexpected,
        input: unexpected,
        guidance: unexpected,
        answer: unexpected,
        cancel: unexpected,
      }),
      subscribeRunOutcome(onOutcome) {
        listener = onOutcome
        return () => {}
      },
    },
    { ...task, projectRoot },
    'trial',
    new AbortController().signal,
    'trial',
    workspace
  )
  assert.equal(result, 'Done')
  assert.deepEqual(workspace.listRecentProjects(), [])
  const unexpectedRun = () => assert.fail('missing projects must not be submitted')
  await assert.rejects(
    runScheduledTask(
      { resolve: unexpectedRun, subscribeRunOutcome: unexpectedRun },
      { ...task, projectRoot: join(projectRoot, 'missing') },
      'manual',
      new AbortController().signal,
      'manual',
      workspace
    ),
    { code: 'ENOENT' }
  )
})
