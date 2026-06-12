
import { defineVelaTool } from '../../ToolTypes'

import type { WaitForObservationInput } from './WaitForObservation'
import { waitForObservationSchema } from './WaitForObservation'
import { runWaitForObservation } from './WaitForObservationRunner'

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
  execute: runWaitForObservation,
})
const waitForObservationTools = {
  wait_for_observation: waitForObservation,
}

export { waitForObservationTools }
