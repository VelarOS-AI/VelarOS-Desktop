

import { TimerScope } from '@velaros/core/utils/TimerScope'

import { defineVelaTool } from '../../ToolTypes'

import type { WaitForObservationInput, WaitForObservationResult } from './WaitForObservation'
import { buildInitialObservation, buildResult, createObserver, DEFAULT_INTERVAL_MS, DEFAULT_TIMEOUT_MS, isAbortError, waitForObservationSchema } from './WaitForObservation'

const waitForObservation = defineVelaTool<WaitForObservationInput>({
  name: 'wait_for_observation',
  role: 'control',
  category: 'general',
  summary: '等待一个短时可观察条件。',
  suitable: ['需要等待 dev server、后台输出、端口、HTTP、文件变化或浏览器页面稳定。'],
  forbidden: ['不要用它创建定时任务或长期自动化。'],
  usage: ['传明确 reason、timeoutMs 和 target；按 target.kind 选择对应字段。'],
  examples: [{ reason: "server boot", target: { kind: "port", port: 5173, expected: "open" } }],
  notes: ['返回最新观察证据给模型继续决策。'],
  schema: waitForObservationSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx): Promise<WaitForObservationResult> => {
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const intervalMs = input.intervalMs ?? DEFAULT_INTERVAL_MS
    const startedAt = Date.now()
    const deadline = startedAt + timeoutMs
    const timers = new TimerScope({ name: 'wait_for_observation' })
    let attempts = 0
    let lastObservation = buildInitialObservation(input.target)

    try {
      ctx.abortSignal.throwIfAborted()

      if (input.target.kind === 'duration') {
        attempts = 1
        await timers.sleep(timeoutMs, {
          signal: ctx.abortSignal,
          label: 'wait_for_observation.duration',
          unref: true,
        })
        lastObservation = {
          kind: 'duration',
          matched: true,
          summary: `Waited for ${timeoutMs}ms.`,
          evidence: null,
        }
        return buildResult('observed', input, startedAt, attempts, lastObservation)
      }

      const observe = createObserver(input.target, ctx, startedAt)

      while (Date.now() <= deadline) {
        ctx.abortSignal.throwIfAborted()
        attempts += 1
        lastObservation = await observe()

        if (lastObservation.matched) {
          return buildResult('observed', input, startedAt, attempts, lastObservation)
        }

        const remainingMs = deadline - Date.now()
        if (remainingMs <= 0) {
          break
        }

        await timers.sleep(Math.min(intervalMs, remainingMs), {
          signal: ctx.abortSignal,
          label: 'wait_for_observation.poll',
          unref: true,
        })
      }

      return buildResult('timeout', input, startedAt, attempts, lastObservation)
    } catch (error) {
      if (isAbortError(error)) {
        return buildResult('aborted', input, startedAt, attempts, {
          ...lastObservation,
          summary: 'Wait was aborted before the observation condition matched.',
        })
      }

      throw error
    } finally {
      timers.dispose()
    }
  },
})
const waitForObservationTools = {
  wait_for_observation: waitForObservation,
}

export { waitForObservationTools }
