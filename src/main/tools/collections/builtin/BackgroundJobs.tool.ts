import { AppError } from '@velaros/core/error'

import { defineVelaTool } from '../../ToolTypes'

import {
  filterBackgroundJobOutput,
  formatBackgroundJobOutput,
  type ReadBackgroundJobOutputInput,
  readBackgroundJobOutputSchema,
} from './BackgroundJobs'

const readBackgroundJobOutput = defineVelaTool<ReadBackgroundJobOutputInput>({
  name: 'read_background_job_output',
  role: 'control',
  category: 'general',
  summary: '读取当前会话内核后台 job 的新增或完整输出。',
  suitable: [
    'dispatch_agent(mode=async) 已启动后台子 Agent，后续需要查看其结果或错误输出。',
    '后台 job 通知提示任务完成、失败或可能停滞，需要检查输出后再继续。',
    '需要非阻塞地轮询后台任务输出，而不是 sleep 或重复派发同一任务。',
  ],
  forbidden: [
    '不要用它读取系统 shell 命令历史；系统后台命令仍使用 list_background_tasks / wait_for_observation。',
    '不要在没有 job_id 时猜测；先从 dispatch_agent 返回或后台通知中取得 job id。',
  ],
  usage: [
    '默认 mode=incremental，只返回新增输出并推进游标；需要完整缓存时用 mode=snapshot。',
    'filter 是正则表达式，只保留匹配行；正则无效会返回 VALIDATION 错误。',
    '如果没有新增输出，工具会明确返回 no new output，不代表 job 不存在。',
  ],
  examples: [
    {
      job_id: 'subagent:abc:background:123',
      mode: 'incremental',
      filter: 'error|failed|summary',
    },
  ],
  notes: [
    '该工具只访问当前会话拥有的内核后台 job；跨会话或不存在的 job 会返回 not found。',
    '它不等待任务完成；需要等待外部条件时继续使用 wait_for_observation。',
  ],
  schema: readBackgroundJobOutputSchema,
  permissions: [],
  isAvailable: (ctx) => !!ctx.readBackgroundJobOutput,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.readBackgroundJobOutput) {
      throw new AppError('VALIDATION', '后台 job 输出读取当前不可用。')
    }

    const snapshot = await ctx.readBackgroundJobOutput({
      jobId: input.job_id,
      mode: input.mode ?? 'incremental',
    })
    if (!snapshot) {
      return `Background job "${input.job_id}" was not found for this session.`
    }

    const output = filterBackgroundJobOutput(snapshot.output, input.filter)
    return formatBackgroundJobOutput(snapshot, output)
  },
})

const backgroundJobTools = {
  read_background_job_output: readBackgroundJobOutput,
}

export { backgroundJobTools }
