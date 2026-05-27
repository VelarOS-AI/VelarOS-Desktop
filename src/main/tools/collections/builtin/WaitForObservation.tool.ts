import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

import { z } from 'zod'

import { isPathInsideRoot } from '@velaros/core/utils/PathContainmentHelper'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'
import type {
  SystemBackgroundTaskRecord,
  SystemCommandRunRecord,
  SystemOpenPortInfo,
} from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { ToolContext, VelaTool } from '../../ToolTypes'
import { DEFAULT_INTERVAL_MS, DEFAULT_TIMEOUT_MS, HTTP_REQUEST_TIMEOUT_MS, MAX_INTERVAL_MS, MAX_TIMEOUT_MS, TEXT_EXCERPT_CHARS, backgroundTaskEvidence, backgroundTaskTargetSchema, browserPageTargetSchema, buildBackgroundTaskMissSummary, buildHttpMissSummary, buildInitialObservation, buildNextSuggestedAction, buildResult, buildTextExcerpt, commandRunEvidence, commandRunTargetSchema, createBrowserPageObserver, createObserver, durationTargetSchema, errorMessage, fileTargetSchema, httpTargetSchema, isAbortError, observeBackgroundTask, observeCommandRun, observeFile, observeHttp, observePort, portEvidence, portTargetSchema, requireWorkspaceRoot, resolveWorkspaceFilePath, waitForObservationSchema, waitTargetSchema } from './WaitForObservation'
import type { Observation, Observer, WaitForObservationInput, WaitForObservationResult, WaitTarget } from './WaitForObservation'

const waitForObservation: VelaTool<WaitForObservationInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '等待一个短时可观察条件。',
    suitable: ['需要等待 dev server、后台输出、端口、HTTP、文件变化或浏览器页面稳定。'],
    forbidden: ['不要用它创建定时任务或长期自动化。'],
    usage: ['传明确 reason、timeoutMs 和 target；按 target.kind 选择对应字段。'],
    examples: ['等端口开放：wait_for_observation({ reason: "server boot", target: { kind: "port", port: 5173, expected: "open" } })。'],
    notes: ['返回最新观察证据给模型继续决策。'],
  }),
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
}
const waitForObservationTools = {
  wait_for_observation: waitForObservation,
}

export { waitForObservationTools }
