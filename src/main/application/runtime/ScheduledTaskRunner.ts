import type { ScheduledTaskDraft } from '@velaros/ipc'

import { createRuntime } from '@velaros-ai/velaros'
import { localContextStorage } from '@velaros-ai/velaros/context/node'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { ConversationConfiguration } from './ConversationConfiguration'
import type { SessionAccessApi } from './SessionAccess'

const Workflows = {
  compose: {
    zh: { execute: '直接按任务要求写出成品，使用用户给出的材料。' },
    en: { execute: 'Draft the requested deliverable using the material supplied.' },
  },
  review: {
    zh: { investigate: '从任务材料提取审查标准。', verify: '逐项核对结论，标出证据或缺口。' },
    en: {
      investigate: 'Extract the review criteria from the task material.',
      verify: 'Check each conclusion and show its evidence or the missing information.',
    },
  },
}

/** 无头运行使用现有模型和账户准入，把验收后的正文交给调度器保存。 */
export async function runScheduledTask(
  configuration: Pick<ConversationConfiguration, 'configure'>,
  access: Pick<SessionAccessApi, 'createExecutionLease' | 'revision' | 'subscribe'>,
  task: ScheduledTaskDraft,
  runId: string,
  signal: AbortSignal
): Promise<string> {
  const execution = new AbortController()
  const revision = access.revision
  const lease = access.createExecutionLease()
  const unsubscribe = access.subscribe((_authenticated, next) => {
    if (next !== revision)
      execution.abort(new AppError('AUTH', 'The account changed while the task was running.'))
  })
  const current = AbortSignal.any([signal, execution.signal, AbortSignal.timeout(120_000)])
  try {
    const resolved = await configuration.configure(
      { sessionId: runId, message: { role: 'user', textBlocks: [task.prompt], toolCalls: [] } },
      current
    )
    lease.assertCurrent()
    if (!('model' in resolved))
      throw new AppError('UNAVAILABLE', 'Scheduled tasks require a text model.')

    const storage = localContextStorage({ path: ':memory:' })
    try {
      const runtime = await createRuntime({
        binding: { executionIdentity: 'desktop-user', authorizationScope: 'scheduled-text-v1' },
        model: resolved.model,
        storage,
        promptLanguage: process.env.NODE_ENV === 'development' ? 'zh' : 'en',
        executionDepth: task.workflow === 'compose' ? 'low' : 'high',
        protocol: { allowed: ['done'], transport: resolved.toolProtocol },
        workflow: ({ language }) => ({
          mode: 'replace',
          stages: Workflows[task.workflow][language],
        }),
        moduleAccess: () => false,
        context: { maintenance: false },
        limits: { turns: 4, timeoutMs: 120_000 },
        runner: {
          async run() {
            throw new AppError(
              'FORBIDDEN',
              'This scheduled workflow does not allow script execution.'
            )
          },
        },
      })
      try {
        const session = await runtime.openSession(runId)
        let completed = false
        let result = ''
        for await (const event of session.submit(task.prompt, current)) {
          if (event.type === 'accepted') result = event.text
          if (event.type === 'state') completed = event.status === 'completed'
          if (event.type === 'error') throw new AppError('PROTOCOL', event.message)
        }
        current.throwIfAborted()
        lease.assertCurrent()
        if (!completed || !result.trim())
          throw new AppError('PROTOCOL', 'The scheduled task did not produce a complete answer.')
        return result
      } finally {
        await runtime.close()
      }
    } finally {
      await storage.close()
    }
  } finally {
    unsubscribe()
  }
}
