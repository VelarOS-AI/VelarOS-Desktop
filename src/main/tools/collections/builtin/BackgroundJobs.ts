import { z } from 'zod'

import { AppError } from '@velaros/core/error'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import type { ToolBackgroundJobOutputSnapshot } from '../../ToolTypes'

const readBackgroundJobOutputSchema = z.object({
  job_id: z.string().trim().min(1).max(180).describe(
    parameterDescription({
      description: '后台 job id。dispatch_agent(mode=async) 返回的 thread_id 不是 job_id；使用工具结果或后续通知中的 job id。',
    })
  ),
  mode: z
    .enum(['incremental', 'snapshot'])
    .default('incremental')
    .describe(
      parameterDescription({
        description: '读取模式。',
        values: [
          'incremental：只返回自上次读取后新增的输出，并推进读取游标。',
          'snapshot：返回当前已缓存的完整输出，不推进读取游标。',
        ],
      })
    ),
  filter: z.string().trim().min(1).max(500).optional().describe(
    parameterDescription({
      description: '可选正则表达式；只保留匹配的输出行。',
    })
  ),
})

type ReadBackgroundJobOutputInput = z.input<typeof readBackgroundJobOutputSchema>

function filterBackgroundJobOutput(output: string, filter?: string): string {
  if (!filter?.trim() || output.isBlank) return output

  let regexp: RegExp
  try {
    regexp = new RegExp(filter)
  } catch (error) {
    throw new AppError('VALIDATION', `Invalid background job output filter: ${String(error)}`)
  }

  return output
    .split('\n')
    .filter((line) => regexp.test(line))
    .join('\n')
}

function formatBackgroundJobOutput(
  snapshot: ToolBackgroundJobOutputSnapshot,
  output: string
): string {
  const header = `[${snapshot.id}] ${snapshot.kind} "${snapshot.label}" ${snapshot.status}`
  if (output.isBlank) {
    return `${header}\n(no new output)`
  }
  return `${header}\n${output}`
}

export {
  filterBackgroundJobOutput,
  formatBackgroundJobOutput,
  type ReadBackgroundJobOutputInput,
  readBackgroundJobOutputSchema,
}
