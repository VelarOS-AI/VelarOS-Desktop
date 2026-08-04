import type { JourneySpec } from '@velaros-ai/agent-lab/protocol'
import { parseJourneySpec } from '@velaros-ai/agent-lab/protocol'
import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

export function replayJourney(taskCase: RealTaskCase): JourneySpec {
  const originDescription =
    taskCase.origin.kind === 'observed'
      ? `真实任务 ${taskCase.origin.recordId}`
      : '经公开基准方法审阅的定制真题'
  return parseJourneySpec({
    id: taskCase.id,
    version: taskCase.version,
    title: taskCase.title,
    description: `显式复跑${originDescription}`,
    tags: ['real-task-replay'],
    space: taskCase.surface,
    budget: {
      toolCalls: null,
      workingMs: null,
      wallClockMs: 7_200_000,
      tokens: null,
      legs: 1,
    },
    setup: {
      adapter: taskCase.workspace.adapter,
      parameters: {
        ...taskCase.workspace.parameters,
        reference: taskCase.workspace.reference,
        digest: taskCase.workspace.digest,
      },
      hygiene: ['isolated-root', 'fresh-session', 'no-credentials', 'explicit-replay'],
    },
    gatingDetectorIds: [
      'stuck-streaming-block',
      'stuck-running-tool',
      'placeholder-leak',
      'tool-retry-loop',
    ],
    legs: [
      {
        id: 'real-task',
        title: taskCase.title,
        prompt: taskCase.prompt,
        weight: 1,
        blocking: true,
        budget: null,
        continueOn: [],
        driverParameters:
          taskCase.coverage.modelRequirement === 'vision'
            ? { config: { provider: 'airjelly', model: 'pro' } }
            : {},
        criteria: [
          {
            id: 'native-execution-terminal',
            verifierId: 'desktop-execution-terminal',
            parameters: {},
            weight: 1,
            gate: true,
          },
          {
            id: 'real-task-acceptance',
            verifierId: 'desktop-real-task-acceptance',
            parameters: { contracts: taskCase.acceptance },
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
}
