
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
  examples: [
    // 等 dev server 端口开放
    { reason: 'server boot', target: { kind: 'port', port: 5173, expected: 'open' } },
    // 等 HTTP 就绪并命中正文
    { reason: 'app ready', target: { kind: 'http', url: 'http://localhost:5173', textIncludes: 'root' } },
    // 等后台任务输出出现某行
    {
      reason: 'build compiled',
      timeoutMs: 60000,
      target: { kind: 'background_task', taskId: 'job_42', expected: 'output_includes', textIncludes: 'compiled successfully' },
    },
    // 等命令运行结束并通过
    { reason: 'tests done', target: { kind: 'command_run', runId: 'run_7', expected: 'passed' } },
    // 等文件被生成/修改
    { reason: 'artifact written', target: { kind: 'file', path: 'dist/bundle.js', expected: 'exists' } },
    // 等浏览器页面出现文本
    { reason: 'page settled', target: { kind: 'browser_page', expected: 'text_visible', text: 'Loaded' } },
  ],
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
