// 用途：把内部 Agent、Codex、Claude Code 的原生会话生命周期接到同一连续旅程协议。
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { createVelarHooksDriver, VelarHooksClient } from '@velaros-ai/agent-lab/drivers'
import type {
  ExecutorIdentity,
  JourneySpec,
  JsonObject,
  JsonValue,
  LabDriver,
  LegSpec,
  ObservationCoverage,
  ObservationFace,
  SessionHandle,
  TranscriptBlock,
  TrialSpec,
} from '@velaros-ai/agent-lab/protocol'
import { ObservationFaces } from '@velaros-ai/agent-lab/protocol'

import { DesktopCorpusRuntimeManager } from './corpus/CorpusRuntime'
import { readDesktopExecutionEvidence } from './DesktopExecutionEvidence'
import { applyLegMutation, prepareFixture, resolveFixtureRoot } from './Fixtures'

export const DesktopExecutorIds = ['velar-internal', 'codex', 'claude-code'] as const
export type DesktopExecutorId = (typeof DesktopExecutorIds)[number]

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requireSuccess(
  command: string,
  response: { readonly ok: boolean; readonly error?: JsonValue }
): void {
  if (response.ok) return
  throw new Error(`Velar hooks ${command} failed: ${JSON.stringify(response.error ?? null)}`)
}

function observedFaces(entries: Partial<Record<ObservationFace, ObservationCoverage>>) {
  return Object.fromEntries(
    ObservationFaces.map((face) => [face, entries[face] ?? 'none'])
  ) as Record<ObservationFace, ObservationCoverage>
}

function identity(executorId: DesktopExecutorId, trial: TrialSpec): ExecutorIdentity {
  if (executorId === 'velar-internal')
    return {
      executorId,
      adapterVersion: 'desktop-hooks-v3',
      cliVersion: null,
      provider: 'velaros',
      model: null,
      modelRevision: null,
      contextWindow: null,
      reasoningProfile: null,
      configuration: { arm: trial.arm, nativeRuntime: 'kernel-session' },
    }
  return {
    executorId,
    adapterVersion: 'desktop-hooks-v3',
    cliVersion: null,
    provider: executorId === 'codex' ? 'openai' : 'anthropic',
    model: null,
    modelRevision: null,
    contextWindow: null,
    reasoningProfile: null,
    configuration: { arm: trial.arm, nativeRuntime: 'engine-coordinator', engineId: executorId },
  }
}

function hookParameters(leg: LegSpec): JsonObject {
  const config = leg.driverParameters.config
  return isRecord(config) ? { config } : {}
}

function externalExecutorUnavailable(transcript: readonly TranscriptBlock[]): string | null {
  const lastAssistantText = [...transcript]
    .reverse()
    .find(
      (block) =>
        block.role === 'assistant' && block.kind === 'text' && typeof block.text === 'string'
    )?.text
  if (!lastAssistantText) return null
  const match = /^(?:Codex|Claude Code) 执行失败：(.+)$/u.exec(lastAssistantText.trim())
  return match ? match[1]! : null
}

function modelInputUnavailable(transcript: readonly TranscriptBlock[]): string | null {
  const lastAssistantText = [...transcript]
    .reverse()
    .find(
      (block) =>
        block.role === 'assistant' && block.kind === 'text' && typeof block.text === 'string'
    )?.text
  if (!lastAssistantText) return null
  return /当前模型.+未声明支持.+输入类型.+image/iu.test(lastAssistantText)
    ? lastAssistantText.trim()
    : null
}

function withWorkspaceContract(
  session: SessionHandle,
  leg: LegSpec,
  space: JourneySpec['space'],
  renderPrompt: (prompt: string) => string
): LegSpec {
  const root = session.metadata.workspaceRoot
  if (typeof root !== 'string') return leg
  const prompt = renderPrompt(leg.prompt)
  const environmentBoundary = '除非任务明确要求，不得安装软件包、修改全局环境或修改 shell 配置。'
  const contract = space === 'project'
    ? `这是可复现实验。当前项目根目录是 ${root}；项目工具的路径必须相对当前项目解析，不得使用系统文件工具绕过项目边界，不得读写项目之外或处理凭据。${environmentBoundary}`
    : space === 'browser'
      ? `这是可复现实验。隔离网站已经作为当前浏览器工作区激活；必须使用浏览器工具观察和操作该网站，不得用系统或项目工具绕过页面交互，不得访问任务未授权的其他站点或处理凭据。${environmentBoundary}`
      : `这是可复现实验。唯一授权工作目录是 ${root}；系统文件工具必须使用该目录内的绝对路径，不得读写该目录之外，不得读取或处理凭据。${environmentBoundary}`
  return {
    ...leg,
    prompt: `${contract}\n\n${prompt}`,
  }
}

export interface DesktopDriverOptions {
  readonly trial: TrialSpec
  readonly journey: JourneySpec
  readonly client?: VelarHooksClient
}

export function createDesktopDriver(options: DesktopDriverOptions): LabDriver {
  if (!DesktopExecutorIds.includes(options.trial.executorId as DesktopExecutorId)) {
    throw new Error(`Unknown Desktop Agent Lab executor: ${options.trial.executorId}`)
  }
  const executorId = options.trial.executorId as DesktopExecutorId
  const external = executorId !== 'velar-internal'
  let currentIdentity = identity(executorId, options.trial)
  const configuredRetries = Number(process.env.VELAR_AGENT_LAB_HOOK_RETRIES ?? 2)
  const client =
    options.client ??
    new VelarHooksClient({
      source: `agent-lab:${executorId}`,
      retries:
        Number.isInteger(configuredRetries) && configuredRetries >= 0 ? configuredRetries : 2,
      retryMs: 1_000,
    })
  const corpusRuntime = new DesktopCorpusRuntimeManager()
  const commandExtras: JsonObject = {
    ...(external ? { engineId: executorId } : {}),
  }
  const base = createVelarHooksDriver({
    id: `desktop-hooks:${executorId}`,
    identity: identity(executorId, options.trial),
    client,
    commandExtras,
    resolveWorkspaceRoot: resolveFixtureRoot,
    resolveSpace: () => (external ? 'engine' : options.journey.space),
    sendParameters: (session, leg) => {
      const imageAttachment = corpusRuntime.imageAttachment(session)
      return {
        ...hookParameters(leg),
        ...(options.journey.space === 'browser'
          ? { browserSiteUrl: corpusRuntime.fixtureUrl(session) }
          : {}),
        ...(imageAttachment ? { imageAttachments: [imageAttachment] } : {}),
      }
    },
    classifyUnavailable: external ? externalExecutorUnavailable : modelInputUnavailable,
    prepare: async (session, setup) => {
      if (options.trial.arm) {
        const response = await client.command({
          kind: 'governance_op',
          op: 'set_arm',
          arm: options.trial.arm,
        })
        requireSuccess('governance_op set_arm', response)
      }
      await prepareFixture(session, setup)
      await corpusRuntime.prepare(session, setup, client)
    },
    polling: { confirmation: 'wait' },
    capabilities: {
      observes: external
        ? observedFaces({ transcript: 'full', runtime: 'full' })
        : observedFaces({
            transcript: 'full',
            turns: 'partial',
            runtime: 'full',
            usage: 'partial',
            'context-residency': 'partial',
          }),
      settleSignal: 'coordinator-idle',
      preservesNativeExecution: true,
    },
  })

  const interrupted = new Set<string>()
  const shadows = new Map<string, SessionHandle>()

  return {
    ...base,
    identity: async () => currentIdentity,
    capabilities: async () => {
      const response = await client.command({ kind: 'bridge_ping', timeoutMs: 3_000 })
      requireSuccess('bridge_ping', response)
      return base.capabilities()
    },
    send: async (session, leg) => {
      await applyLegMutation(session, leg)
      const projected = withWorkspaceContract(session, leg, options.journey.space, (prompt) =>
        corpusRuntime.renderPrompt(session, prompt)
      )
      const action = leg.driverParameters.action
      if (action === 'concurrent-session') {
        const prompt = leg.driverParameters.prompt
        if (typeof prompt !== 'string') throw new Error('concurrent-session requires a prompt')
        const shadow: SessionHandle = {
          ...session,
          id: `lab-shadow-${randomUUID()}`,
          externalId: `lab-shadow-${randomUUID()}`,
        }
        shadows.set(session.id, shadow)
        await base.send(shadow, {
          ...projected,
          id: `${leg.id}-shadow`,
          prompt,
          driverParameters: {},
        })
      }
      await base.send(session, projected)
      if (action === 'double-send') {
        const followup = leg.driverParameters.followup
        if (typeof followup !== 'string') throw new Error('double-send requires a followup')
        await base.send(session, {
          ...projected,
          id: `${leg.id}-followup`,
          prompt: followup,
          driverParameters: {},
        })
      }
      if (action === 'abort-after-send') {
        const delayMs = leg.driverParameters.delayMs
        await delay(typeof delayMs === 'number' ? delayMs : 1_500)
        await base.abort(session, `scripted interruption at ${leg.id}`)
        interrupted.add(session.id)
      }
    },
    waitSettled: async (session, request) => {
      if (interrupted.delete(session.id))
        return {
          kind: 'aborted',
          detectorId: 'scripted-interruption',
          reason: 'Desktop Agent Lab intentionally interrupted this leg',
        }
      let outcome = await base.waitSettled(session, request)
      while (outcome.kind === 'awaiting-input') {
        const resolved = await corpusRuntime.resolvePendingInteraction(session, client)
        if (!resolved) break
        outcome = await base.waitSettled(session, request)
      }
      if (outcome.kind === 'settled') {
        await corpusRuntime.confirmScheduleProposal(session, client)
      }
      if (!external && outcome.kind === 'settled') {
        const execution = await readDesktopExecutionEvidence(session.externalId ?? session.id)
        if (execution) {
          currentIdentity = {
            ...currentIdentity,
            provider: execution.provider ?? currentIdentity.provider,
            model: execution.model ?? currentIdentity.model,
            configuration: {
              ...currentIdentity.configuration,
              nativeRunId: execution.runId,
              nativeTerminalStatus: execution.status,
            },
          }
        }
      }
      return outcome
    },
    closeSession: async (session) => {
      const shadow = shadows.get(session.id)
      if (shadow) {
        await base.abort(shadow, 'continuous journey finished').catch(() => undefined)
        await base.closeSession(shadow)
        shadows.delete(session.id)
      }
      try {
        await base.closeSession(session)
      } finally {
        await corpusRuntime.close(session)
        if (options.trial.arm) {
          const response = await client.command({ kind: 'governance_op', op: 'reset' })
          requireSuccess('governance_op reset', response)
        }
      }
    },
  }
}
