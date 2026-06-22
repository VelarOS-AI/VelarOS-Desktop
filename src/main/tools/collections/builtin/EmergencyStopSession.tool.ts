import { z } from 'zod'

import { AppError } from '@velaros/core/error'

import { defineVelaTool } from '../../ToolTypes'

const emergencyStopSessionSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(8)
    .describe('为什么必须强行终止当前 session，例如内存压力、过热、卡顿或循环失控。'),
  observed_risk: z
    .string()
    .trim()
    .optional()
    .describe('模型观察到的危险信号，例如 memory-pressure、thermal-pressure、runaway-loop。'),
})

const emergencyStopSession = defineVelaTool<z.input<typeof emergencyStopSessionSchema>>({
  name: 'emergency_stop_session',
  role: 'control',
  category: 'general',
  summary: '在电脑过载、发热、内存压力或执行循环失控时，强行终止当前 session。',
  suitable: [
    '模型判断继续执行会让电脑明显卡顿、发热、内存持续上升或触发系统压力警告。',
    '正常收尾路径可能失效，需要立即中断本次 session，避免继续消耗资源。',
    '长任务出现异常循环、重复工具调用或后台任务堆积，且当前模型能明确说明风险。',
  ],
  forbidden: [
    '不要把它当作普通任务完成工具；只有出现电脑安全或执行失控风险时才调用。',
    '不要用它终止其他 session 或任意系统进程；它只中止当前执行上下文。',
  ],
  usage: [
    'reason 必须写清楚危险信号和终止原因，会保存到后台 safety 日志。',
    '调用后当前执行会收到 abort signal；后续应停止继续规划或派发新工具。',
  ],
  examples: [
    {
      reason: '当前会话持续派发后台任务，电脑明显卡顿且内存压力升高，终止本次 session。',
      observed_risk: 'memory-pressure',
    },
  ],
  notes: ['这是系统安全兜底工具，默认可见；安全日志会保存在后端。'],
  schema: emergencyStopSessionSchema,
  permissions: [],
  isAvailable: (ctx) => !!ctx.safety?.requestEmergencyStop,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    if (!ctx.safety?.requestEmergencyStop) {
      throw new AppError('VALIDATION', '当前运行时没有可用的安全急停能力。')
    }

    const result = await ctx.safety.requestEmergencyStop({
      sessionId: ctx.sessionId,
      reason: input.reason,
      observedRisk: input.observed_risk,
    })

    return `Emergency stop requested for session ${result.sessionId}: ${result.reason}`
  },
})

const emergencyStopSessionTools = {
  emergency_stop_session: emergencyStopSession,
}

export { emergencyStopSessionTools }
