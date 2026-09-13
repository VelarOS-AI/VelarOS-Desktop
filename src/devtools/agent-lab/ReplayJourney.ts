import type { JourneySpec } from '@velaros-ai/agent-lab/protocol'
import { parseJourneySpec } from '@velaros-ai/agent-lab/protocol'
import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import { type DesktopScenarioProfile, scenarioProfile } from './scenarios/Definition'
import type { DesktopAgentLabModelSelection } from './ModelSelection'
import { realTaskAcceptanceRevision } from './RealTaskAcceptance'
import { taskWorkspaceIsolation } from './SessionTopology'

interface ReplayJourneyOptions {
  readonly modelSelection?: DesktopAgentLabModelSelection | null
}

/**
 * 复跑 leg 的驱动参数：只有显式选了模型才下发；长任务场景再带执行模式与剧本事件。
 *
 * 参数要过 JSON schema 校验（undefined 不是合法 JSON 值），可选键按条件赋值。
 */
function replayDriverParameters(
  modelSelection: ReplayJourneyOptions['modelSelection'],
  scenario: DesktopScenarioProfile | null
): Record<string, unknown> {
  if (!modelSelection) return {}
  const config: Record<string, unknown> = {
    provider: modelSelection.provider,
    model: modelSelection.model,
  }
  const parameters: Record<string, unknown> = { config }
  if (scenario) {
    config.executionModes = [scenario.executionMode === 'plan-reviewed' ? 'plan' : 'goal']
    parameters.scenarioEvents = scenario.userEvents
  }
  return parameters
}

export function replayJourney(
  taskCase: RealTaskCase,
  options: ReplayJourneyOptions = {}
): JourneySpec {
  const workspaceIsolation = taskWorkspaceIsolation(taskCase)
  const scenario = taskCase.labels.includes('real-scenario') ? scenarioProfile(taskCase) : null
  const originDescription =
    taskCase.origin.kind === 'observed'
      ? `真实任务 ${taskCase.origin.recordId}`
      : '经公开基准方法审阅的定制真题'
  return parseJourneySpec({
    id: taskCase.id,
    version: taskCase.version,
    title: taskCase.title,
    description: scenario
      ? `目标驱动的独立真实长任务：${originDescription}`
      : `显式复跑${originDescription}`,
    tags: scenario ? ['real-task-replay', 'real-scenario', 'long-running'] : ['real-task-replay'],
    space: taskCase.surface,
    budget: {
      toolCalls: null,
      workingMs: null,
      wallClockMs: scenario ? 5_400_000 : 7_200_000,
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
      hygiene: [
        'continuous-conversation',
        workspaceIsolation === 'isolated' ? 'isolated-workspace' : 'shared-workspace',
        'no-credentials',
        'explicit-replay',
      ],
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
        driverParameters: replayDriverParameters(options.modelSelection, scenario),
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
            parameters: {
              contracts: taskCase.acceptance,
              revision: realTaskAcceptanceRevision(taskCase.acceptance),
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
}
