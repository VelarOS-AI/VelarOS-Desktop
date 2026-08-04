// 用途：只保留基础设施探针；产品能力评测来自真实任务记录与显式固化案例。
import type { JourneySpec } from '@velaros-ai/agent-lab/protocol'
import { parseJourneySpec } from '@velaros-ai/agent-lab/protocol'

const DriverProbeJourney: JourneySpec = parseJourneySpec({
  id: 'desktop-driver-probe',
  version: 1,
  title: 'Desktop 驱动连通探针',
  description: '仅验证真实 app 发送、工具写入与确定性验收链；不代表产品能力回归。',
  tags: ['probe', 'infrastructure'],
  space: 'project',
  budget: {
    toolCalls: 20,
    workingMs: null,
    wallClockMs: 600_000,
    tokens: 40_000,
    legs: 1,
  },
  setup: {
    adapter: 'desktop-fixture',
    parameters: { fixture: 'driver-probe' },
    hygiene: ['isolated-root', 'fresh-session', 'no-credentials'],
  },
  gatingDetectorIds: ['stuck-streaming-block', 'stuck-running-tool', 'tool-retry-loop'],
  legs: [
    {
      id: 'write-proof',
      title: '写入连通证明',
      prompt: '创建 driver-proof.txt，内容严格为 VELAR-DRIVER-PROBE，并确认文件内容。',
      weight: 1,
      blocking: true,
      budget: null,
      continueOn: [],
      driverParameters: {},
      criteria: [
        {
          id: 'native-execution-terminal',
          verifierId: 'desktop-execution-terminal',
          parameters: {},
          weight: 1,
          gate: true,
        },
        {
          id: 'deterministic-acceptance',
          verifierId: 'desktop-real-task-acceptance',
          parameters: {
            contracts: [
              {
                id: 'proof-file',
                kind: 'file',
                description: '驱动能够让真实 app 在授权工作区写入指定内容',
                parameters: { path: 'driver-proof.txt', contains: 'VELAR-DRIVER-PROBE' },
                gate: true,
              },
            ],
          },
          weight: 1,
          gate: true,
        },
        {
          id: 'storage-integrity',
          verifierId: 'desktop-storage-integrity',
          parameters: {},
          weight: 1,
          gate: true,
        },
      ],
    },
  ],
})

export const DesktopJourneyCatalog = Object.freeze([DriverProbeJourney])

export const DesktopSuites = Object.freeze({
  probe: [DriverProbeJourney.id],
})
