// 用途：把内部 Agent、Codex、Claude Code 的原生会话生命周期接到同一连续旅程协议。
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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
  WatchSample,
} from '@velaros-ai/agent-lab/protocol'
import { ObservationFaces } from '@velaros-ai/agent-lab/protocol'

import { DesktopCorpusRuntimeManager } from './corpus/CorpusRuntime'
import type { ScenarioUserEvent } from './scenarios/Definition'
import {
  type CampaignAttemptRecord,
  isMatchingCampaignAttempt,
  latestTranscriptPromptTimestamp,
  promptDigest,
  readCampaignAttempt,
  writeCampaignAttempt,
} from './AttemptRecovery'
import { readDesktopExecutionEvidence } from './DesktopExecutionEvidence'
import { applyLegMutation, prepareFixture, resolveFixtureRoot } from './Fixtures'
import type { DesktopAgentLabSessionTarget } from './SessionTopology'

export const DesktopExecutorIds = ['velar-internal', 'codex', 'claude-code'] as const
export type DesktopExecutorId = (typeof DesktopExecutorIds)[number]

/**
 * Agent Lab conversations are durable, but every sampled task owns an independent evidence window.
 * Reusing the whole session trace makes an old tool count fire a new scenario event before the new
 * native execution has even entered running state.
 */
export const DesktopAgentLabObservationScope = 'leg' as const

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

interface ScenarioEventRecord {
  readonly id: string
  readonly trigger: ScenarioUserEvent['trigger']
  readonly message: string
  readonly deliveredAt: number
  readonly delivery: 'running-guidance' | 'checkpoint-followup'
}

interface ScenarioExecutionState {
  readonly startedAt: number
  readonly events: readonly ScenarioUserEvent[]
  readonly delivered: Map<string, ScenarioEventRecord>
  lastWatchSignature: string | null
  lastWatchAt: number
}

function scenarioEvents(leg: LegSpec): readonly ScenarioUserEvent[] {
  if (!Array.isArray(leg.driverParameters.scenarioEvents)) return []
  return leg.driverParameters.scenarioEvents.flatMap((value) => {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.message !== 'string') return []
    const trigger = value.trigger
    if (!isRecord(trigger) || typeof trigger.kind !== 'string') return []
    if (trigger.kind === 'first-tool-error' || trigger.kind === 'after-first-settle')
      return [{ id: value.id, message: value.message, trigger: { kind: trigger.kind } }]
    if (
      (trigger.kind === 'elapsed-ms' ||
        trigger.kind === 'tool-calls' ||
        trigger.kind === 'context-percent') &&
      typeof trigger.atLeast === 'number' &&
      Number.isFinite(trigger.atLeast) &&
      trigger.atLeast >= 0
    ) return [
        {
          id: value.id,
          message: value.message,
          trigger: { kind: trigger.kind, atLeast: trigger.atLeast },
        } as ScenarioUserEvent,
      ]
    return []
  })
}

function scenarioToolCalls(sample: WatchSample) {
  return sample.observation.turns.flatMap((turn) => turn.toolCalls)
}

function eventIsDue(
  event: ScenarioUserEvent,
  state: ScenarioExecutionState,
  sample: WatchSample
): boolean {
  if (event.trigger.kind === 'elapsed-ms') return Date.now() - state.startedAt >= event.trigger.atLeast
  const calls = scenarioToolCalls(sample)
  if (event.trigger.kind === 'tool-calls') return calls.length >= event.trigger.atLeast
  if (event.trigger.kind === 'first-tool-error') return calls.some((call) => call.isError === true)
  if (event.trigger.kind === 'after-first-settle') return false
  return (sample.observation.runtime?.contextPercent ?? 0) >= event.trigger.atLeast
}

function scenarioTracePath(session: SessionHandle): string | null {
  const root = session.metadata.workspaceRoot
  return typeof root === 'string' ? join(root, '.agent-lab-scenario-events.json') : null
}

async function readDeliveredScenarioEvents(session: SessionHandle): Promise<ScenarioEventRecord[]> {
  const path = scenarioTracePath(session)
  if (!path) return []
  const value = await readFile(path, 'utf8').then(JSON.parse).catch(() => null)
  if (!value || typeof value !== 'object' || !Array.isArray(value.events)) return []
  return value.events.filter(
    (event: unknown): event is ScenarioEventRecord =>
      !!event &&
      typeof event === 'object' &&
      typeof (event as ScenarioEventRecord).id === 'string' &&
      typeof (event as ScenarioEventRecord).deliveredAt === 'number'
  )
}

async function persistScenarioEvents(
  session: SessionHandle,
  state: ScenarioExecutionState
): Promise<void> {
  const path = scenarioTracePath(session)
  if (!path) return
  await writeFile(
    path,
    `${JSON.stringify(
      {
        schema: 'velaros/agent-lab-scenario-events@1',
        sessionId: session.externalId ?? session.id,
        startedAt: state.startedAt,
        updatedAt: Date.now(),
        events: [...state.delivered.values()],
      },
      null,
      2
    )}\n`,
    'utf8'
  )
}

function requireSuccess(
  command: string,
  response: { readonly ok: boolean; readonly error?: JsonValue }
): void {
  if (response.ok) return
  throw new Error(`Velar hooks ${command} failed: ${JSON.stringify(response.error ?? null)}`)
}

function runtimeStatusBusy(value: JsonValue | undefined): boolean {
  if (!isRecord(value)) return false
  return (
    value.running === true ||
    value.pendingPrompt === true ||
    (typeof value.queuedInputs === 'number' && value.queuedInputs > 0)
  )
}

function runtimeStatusAwaitingInput(value: JsonValue | undefined): boolean {
  return (
    isRecord(value) && (value.hasPendingConfirmation === true || value.hasPendingInput === true)
  )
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
  const baseConfig = isRecord(config) ? config : {}
  const provider = typeof baseConfig.provider === 'string' ? baseConfig.provider.trim() : ''
  const model = typeof baseConfig.model === 'string' ? baseConfig.model.trim() : ''
  if (!provider || !model) {
    throw new Error(
      'Desktop Agent Lab model selection is required; specify both --provider and --model'
    )
  }
  return { config: { ...baseConfig, provider, model, requireExactModel: true } }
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

function nativeExecutionFailureDetail(
  execution: NonNullable<Awaited<ReturnType<typeof readDesktopExecutionEvidence>>>
): string {
  const reason = [execution.errorCode, execution.errorMessage].filter(Boolean).join(': ')
  return `Native execution ${execution.runId} ended as ${execution.status}${reason ? ` (${reason})` : ''}`
}

function withWorkspaceContract(
  session: SessionHandle,
  leg: LegSpec,
  space: JourneySpec['space'],
  renderPrompt: (prompt: string) => string,
  workTurnContract?: string
): LegSpec {
  const root = session.metadata.workspaceRoot
  if (typeof root !== 'string') return leg
  const prompt = renderPrompt(leg.prompt)
  const contract = desktopWorkspaceContract(root, space)
  return {
    ...leg,
    prompt: `${contract}${workTurnContract ? `\n${workTurnContract}` : ''}\n\n${prompt}`,
  }
}

export function desktopWorkspaceContract(root: string, space: JourneySpec['space']): string {
  const environmentBoundary =
    '全局软件安装、环境与 shell 配置均不在本轮授权范围，任务正文明确授权时除外。'
  return space === 'project'
    ? `这是可复现实验。当前项目根目录是 ${root}；项目能力以该根目录为相对路径基准，系统文件能力不属于本项目的越界通道。项目外资源与凭据均未授权。${environmentBoundary}`
    : space === 'browser'
      ? `这是可复现实验。隔离网站已作为当前浏览器工作区激活；交互权威是浏览器能力，系统与项目能力不属于页面交互通道。其他站点与凭据均未授权。${environmentBoundary}`
      : `这是可复现实验。唯一授权工作目录是 ${root}；系统文件能力的路径仅以该目录内的绝对路径为合法边界。内部 logPath 属于产生它的受管续取能力，系统文件能力无权以其绕过工作区。凭据均未授权。${environmentBoundary}`
}

export function desktopWorkTurnContract(
  attempt: Pick<CampaignAttemptRecord, 'taskId' | 'taskDigest' | 'runtimeDigest' | 'generation'>,
  workspaceState: 'reset' | 'preserved'
): string {
  const turnId = `${attempt.taskId}@${attempt.taskDigest.slice(0, 12)}.${attempt.runtimeDigest.slice(0, 12)}.g${attempt.generation}`
  return workspaceState === 'preserved'
    ? `当前工作轮次是 ${turnId}。这是中断后的续跑，工作区已保留；先检查已有进度，从未完成处继续，不要把历史回答本身当作完成证据。`
    : `当前工作轮次是 ${turnId}。工作区已按本轮任务重新准备；即使历史对话中出现同名任务或“已完成”，也必须以当前工作区状态重新检查并完成本轮。`
}

export function campaignAttemptWorkspaceState(
  generation: number
): 'reset' | 'preserved' {
  return generation > 1 ? 'preserved' : 'reset'
}

/**
 * Desktop execution receipts are session-scoped and may outlive the sampled task. Only a receipt
 * created inside the current scenario window may stop checkpoint follow-ups.
 */
export function nativeExecutionBelongsToScenarioWindow(
  executionStartedAt: number,
  scenarioStartedAt: number
): boolean {
  return executionStartedAt >= scenarioStartedAt - 5_000
}

export interface DesktopDriverOptions {
  readonly trial: TrialSpec
  readonly journey: JourneySpec
  readonly client?: VelarHooksClient
  readonly sessionTarget?: DesktopAgentLabSessionTarget
}

export function agentLabHookRetryOverride(
  value: string | undefined
): Partial<{ readonly retries: number }> {
  if (!value?.trim()) return {}
  const retries = Number(value)
  return Number.isInteger(retries) && retries >= 0 ? { retries } : {}
}

export function createDesktopDriver(options: DesktopDriverOptions): LabDriver {
  if (!DesktopExecutorIds.includes(options.trial.executorId as DesktopExecutorId)) {
    throw new Error(`Unknown Desktop Agent Lab executor: ${options.trial.executorId}`)
  }
  const executorId = options.trial.executorId as DesktopExecutorId
  const external = executorId !== 'velar-internal'
  let currentIdentity = identity(executorId, options.trial)
  const hookRetryOverride = agentLabHookRetryOverride(process.env.VELAR_AGENT_LAB_HOOK_RETRIES)
  const client =
    options.client ??
    new VelarHooksClient({
      source: `agent-lab:${executorId}`,
      ...hookRetryOverride,
      retryMs: 1_000,
    })
  const corpusRuntime = new DesktopCorpusRuntimeManager()
  const scenarioStates = new Map<string, ScenarioExecutionState>()
  const attempts = new Map<
    string,
    {
      record: CampaignAttemptRecord
      readonly recovered: boolean
      readonly alreadyIdle: boolean
      readonly workspaceState: 'reset' | 'preserved'
    }
  >()
  // 命令参数走 JSON：可选键按条件赋值，不写 undefined。
  const commandExtras: Record<string, JsonValue> = {}
  if (external) commandExtras.engineId = executorId
  if (options.sessionTarget) commandExtras.folderId = options.sessionTarget.folderId
  const base = createVelarHooksDriver({
    id: `desktop-hooks:${executorId}`,
    identity: identity(executorId, options.trial),
    client,
    commandExtras,
    createSessionId: options.sessionTarget
      ? () => options.sessionTarget!.memberSessionId
      : undefined,
    resolveWorkspaceRoot: (spec) => resolveFixtureRoot(spec, options.sessionTarget?.workspaceKey),
    resolveSpace: () => (external ? 'engine' : options.journey.space),
    sendParameters: (session, leg) => {
      const imageAttachment = corpusRuntime.imageAttachment(session)
      const parameters: Record<string, JsonValue> = { ...hookParameters(leg) }
      if (options.journey.space === 'browser') {
        parameters.browserSiteUrl = corpusRuntime.fixtureUrl(session)
      }
      if (imageAttachment) parameters.imageAttachments = [imageAttachment]
      return parameters
    },
    classifyUnavailable: external ? externalExecutorUnavailable : modelInputUnavailable,
    observationScope: DesktopAgentLabObservationScope,
    prepare: async (session, setup) => {
      if (options.trial.arm) {
        const response = await client.command({
          kind: 'governance_op',
          op: 'set_arm',
          arm: options.trial.arm,
        })
        requireSuccess('governance_op set_arm', response)
      }
      const attemptTarget = options.sessionTarget?.attempt
      const workspaceRoot = session.metadata.workspaceRoot
      if (attemptTarget && typeof workspaceRoot === 'string') {
        const existingRecord = await readCampaignAttempt(attemptTarget.path)
        const workspaceOwnedByAttempt = await corpusRuntime.ownsExisting(session, setup)
        const sameIdentityAndWorkspace =
          existingRecord &&
          existingRecord.taskId === attemptTarget.identity.taskId &&
          existingRecord.taskDigest === attemptTarget.identity.taskDigest &&
          existingRecord.runtimeDigest === attemptTarget.identity.runtimeDigest &&
          existingRecord.workspaceRoot === workspaceRoot
        if (
          existingRecord?.state === 'interrupted' &&
          sameIdentityAndWorkspace &&
          workspaceOwnedByAttempt &&
          attemptTarget.generation === existingRecord.generation + 1
        ) {
          await corpusRuntime.adoptExisting(session, setup, { executionNeedsFixtures: false })
          const resumed: CampaignAttemptRecord = {
            ...existingRecord,
            generation: attemptTarget.generation,
            memberSessionId: session.externalId ?? session.id,
            state: 'prepared',
            promptDigest: null,
            observationBaseline: null,
            dispatchedAt: null,
            updatedAt: Date.now(),
          }
          await writeCampaignAttempt(attemptTarget.path, resumed)
          attempts.set(session.id, {
            record: resumed,
            recovered: false,
            alreadyIdle: false,
            workspaceState: campaignAttemptWorkspaceState(resumed.generation),
          })
          return
        }
        const matches =
          existingRecord &&
          isMatchingCampaignAttempt(
            existingRecord,
            attemptTarget.identity,
            session.externalId ?? session.id,
            workspaceRoot
          )
        if (
          existingRecord &&
          matches &&
          workspaceOwnedByAttempt &&
          existingRecord.promptDigest &&
          existingRecord.dispatchedAt !== null &&
          (existingRecord.state === 'sending' ||
            existingRecord.state === 'sent' ||
            existingRecord.state === 'settled')
        ) {
          let record: CampaignAttemptRecord = existingRecord
          const inspect = async () => {
            const [statusResponse, transcriptResponse] = await Promise.all([
              client.command({
                kind: 'get_runtime_status',
                sessionId: session.externalId ?? session.id,
              }),
              client.command({
                kind: 'get_transcript',
                sessionId: session.externalId ?? session.id,
              }),
            ])
            requireSuccess('get_runtime_status for attempt recovery', statusResponse)
            requireSuccess('get_transcript for attempt recovery', transcriptResponse)
            const deliveredAt = latestTranscriptPromptTimestamp(
              transcriptResponse.data,
              record.promptDigest!
            )
            return {
              busy: runtimeStatusBusy(statusResponse.data),
              awaitingInput: runtimeStatusAwaitingInput(statusResponse.data),
              delivered:
                deliveredAt !== null &&
                record.dispatchedAt !== null &&
                deliveredAt >= record.dispatchedAt - 5_000,
            }
          }
          let observed = await inspect()
          if (
            record.state === 'sending' &&
            !observed.busy &&
            !observed.awaitingInput &&
            !observed.delivered
          ) {
            await delay(5_000)
            observed = await inspect()
          }
          const accepted = observed.busy || observed.awaitingInput || observed.delivered
          if (accepted) {
            if (record.state === 'sending') {
              record = { ...record, state: 'sent', updatedAt: Date.now() }
              await writeCampaignAttempt(attemptTarget.path, record)
            }
            if (!external && !observed.busy && !observed.awaitingInput && observed.delivered) {
              const execution = await readDesktopExecutionEvidence(session.externalId ?? session.id)
              const belongsToAttempt =
                execution &&
                record.dispatchedAt !== null &&
                execution.startedAt >= record.dispatchedAt - 5_000
              if (
                belongsToAttempt &&
                (execution.status === 'aborted' || execution.status === 'error')
              ) {
                const interruptedRecord: CampaignAttemptRecord = {
                  ...record,
                  state: 'interrupted',
                  updatedAt: Date.now(),
                }
                await writeCampaignAttempt(attemptTarget.path, interruptedRecord)
                throw new Error(
                  `${nativeExecutionFailureDetail(execution)} for ${record.taskId}; ` +
                    'the preserved workspace will resume in the same conversation'
                )
              }
            }
            if (!record.observationBaseline) {
              throw new Error(
                `Cannot recover ${record.taskId}: its durable observation boundary is missing`
              )
            }
            base.restoreObservationBaseline(session, record.observationBaseline)
            await corpusRuntime.adoptExisting(session, setup, {
              executionNeedsFixtures: observed.busy || observed.awaitingInput,
            })
            attempts.set(session.id, {
              record,
              recovered: true,
              alreadyIdle: !observed.busy && !observed.awaitingInput,
              workspaceState: campaignAttemptWorkspaceState(record.generation),
            })
            return
          }
          if (record.state === 'sent' || record.state === 'settled') {
            throw new Error(
              `Refusing to resend accepted attempt ${record.taskId}: its durable transcript is unavailable`
            )
          }
        }
        await prepareFixture(session, setup)
        await corpusRuntime.prepare(session, setup, client)
        const prepared: CampaignAttemptRecord = {
          schema: 'velaros/agent-lab-attempt@3',
          ...attemptTarget.identity,
          generation: attemptTarget.generation,
          memberSessionId: session.externalId ?? session.id,
          workspaceRoot,
          state: 'prepared',
          promptDigest: null,
          observationBaseline: null,
          dispatchedAt: null,
          updatedAt: Date.now(),
        }
        await writeCampaignAttempt(attemptTarget.path, prepared)
          attempts.set(session.id, {
            record: prepared,
            recovered: false,
            alreadyIdle: false,
            workspaceState: 'reset',
          })
        return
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
      const attempt = attempts.get(session.id)
      const projected = withWorkspaceContract(
        session,
        leg,
        options.journey.space,
        (prompt) => corpusRuntime.renderPrompt(session, prompt),
        attempt ? desktopWorkTurnContract(attempt.record, attempt.workspaceState) : undefined
      )
      const events = scenarioEvents(projected)
      if (events.length > 0 && !scenarioStates.has(session.id)) {
        const previous = await readDeliveredScenarioEvents(session)
        scenarioStates.set(session.id, {
          startedAt: Date.now(),
          events,
          delivered: new Map(previous.map((event) => [event.id, event])),
          lastWatchSignature: null,
          lastWatchAt: 0,
        })
      }
      if (attempt?.recovered) {
        const projectedDigest = promptDigest(projected.prompt)
        if (attempt.record.promptDigest !== projectedDigest) {
          throw new Error(
            `Refusing to recover ${attempt.record.taskId}: the projected prompt identity changed`
          )
        }
        return
      }
      if (attempt && options.sessionTarget?.attempt) {
        const observationBaseline = await base.captureObservationBaseline(session)
        const dispatchedAt = Date.now()
        const sending: CampaignAttemptRecord = {
          ...attempt.record,
          state: 'sending',
          promptDigest: promptDigest(projected.prompt),
          observationBaseline,
          dispatchedAt,
          updatedAt: dispatchedAt,
        }
        await writeCampaignAttempt(options.sessionTarget.attempt.path, sending)
        attempts.set(session.id, { ...attempt, record: sending })
      }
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
          driverParameters: { config: projected.driverParameters.config },
        })
      }
      await base.send(session, projected)
      const sentAttempt = attempts.get(session.id)
      if (sentAttempt && options.sessionTarget?.attempt) {
        const sent: CampaignAttemptRecord = {
          ...sentAttempt.record,
          state: 'sent',
          updatedAt: Date.now(),
        }
        await writeCampaignAttempt(options.sessionTarget.attempt.path, sent)
        attempts.set(session.id, { ...sentAttempt, record: sent })
      }
      if (action === 'double-send') {
        const followup = leg.driverParameters.followup
        if (typeof followup !== 'string') throw new Error('double-send requires a followup')
        await base.send(session, {
          ...projected,
          id: `${leg.id}-followup`,
          prompt: followup,
          driverParameters: { config: projected.driverParameters.config },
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
      const recoveredAttempt = attempts.get(session.id)
      const scenarioState = scenarioStates.get(session.id)
      const watchedRequest = scenarioState
        ? {
            ...request,
            onSample: async (sample: WatchSample) => {
              const calls = scenarioToolCalls(sample)
              const toolErrors = calls.filter((call) => call.isError === true).length
              const contextPercent = sample.observation.runtime?.contextPercent ?? null
              const signature = `${calls.length}:${toolErrors}:${contextPercent ?? 'unknown'}:${sample.observation.contextResidency.length}`
              if (
                signature !== scenarioState.lastWatchSignature ||
                Date.now() - scenarioState.lastWatchAt >= 30_000
              ) {
                scenarioState.lastWatchSignature = signature
                scenarioState.lastWatchAt = Date.now()
                process.stdout.write(
                  `${JSON.stringify({
                    kind: 'agent-lab-watch',
                    at: scenarioState.lastWatchAt,
                    sessionId: session.externalId ?? session.id,
                    journeyId: options.journey.id,
                    toolCalls: calls.length,
                    toolErrors,
                    contextPercent,
                    contextEpochs: sample.observation.contextResidency.length,
                    running: sample.observation.runtime?.running ?? null,
                  })}\n`
                )
              }
              const event = scenarioState.events.find(
                (candidate) =>
                  !scenarioState.delivered.has(candidate.id) &&
                  eventIsDue(candidate, scenarioState, sample)
              )
              if (event) {
                const response = await client.command({
                  kind: 'provide_guidance',
                  sessionId: session.externalId ?? session.id,
                  message: event.message,
                })
                requireSuccess(`provide_guidance ${event.id}`, response)
                scenarioState.delivered.set(event.id, {
                  ...event,
                  deliveredAt: Date.now(),
                  delivery: 'running-guidance',
                })
                await persistScenarioEvents(session, scenarioState)
                process.stdout.write(
                  `${JSON.stringify({
                    kind: 'agent-lab-user-event',
                    at: Date.now(),
                    sessionId: session.externalId ?? session.id,
                    journeyId: options.journey.id,
                    eventId: event.id,
                    delivery: 'running-guidance',
                  })}\n`
                )
              }
              return request.onSample(sample)
            },
          }
        : request
      let outcome =
        recoveredAttempt?.recovered && recoveredAttempt.alreadyIdle
          ? { kind: 'settled' as const }
          : await base.waitSettled(session, watchedRequest)
      while (outcome.kind === 'awaiting-input') {
        const resolved = await corpusRuntime.resolvePendingInteraction(session, client)
        if (!resolved) break
        outcome = await base.waitSettled(session, watchedRequest)
      }

      /**
       * The hook driver's settle signal is coordinator-idle, so a native run that ended with an
       * error is idle too. Project that receipt before emitting any checkpoint follow-up; doing it
       * afterwards amplifies one provider/quota failure into every queued user update.
       */
      const projectNativeExecutionOutcome = async (
        settledOutcome: typeof outcome
      ): Promise<typeof outcome> => {
        if (external || settledOutcome.kind !== 'settled') return settledOutcome
        const execution = await readDesktopExecutionEvidence(session.externalId ?? session.id)
        if (!execution) return settledOutcome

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

        const attempt = attempts.get(session.id)
        const observationStartedAt = scenarioState?.startedAt ?? attempt?.record.dispatchedAt ?? null
        const belongsToCurrentRun =
          observationStartedAt !== null &&
          nativeExecutionBelongsToScenarioWindow(execution.startedAt, observationStartedAt)
        if (!belongsToCurrentRun || (execution.status !== 'aborted' && execution.status !== 'error'))
          return settledOutcome

        if (attempt && options.sessionTarget?.attempt) {
          const interruptedRecord: CampaignAttemptRecord = {
            ...attempt.record,
            state: 'interrupted',
            updatedAt: Date.now(),
          }
          await writeCampaignAttempt(options.sessionTarget.attempt.path, interruptedRecord)
          attempts.set(session.id, { ...attempt, record: interruptedRecord })
        }
        return {
          kind: 'unavailable',
          cause: execution.status === 'aborted' ? 'interrupted' : 'agent-unavailable',
          detail: nativeExecutionFailureDetail(execution),
        }
      }

      outcome = await projectNativeExecutionOutcome(outcome)
      while (outcome.kind === 'settled' && scenarioState) {
        const pending = scenarioState.events.find(
          (candidate) => !scenarioState.delivered.has(candidate.id)
        )
        if (!pending) break
        const followup: LegSpec = {
          ...options.journey.legs[0]!,
          id: `${options.journey.legs[0]!.id}-${pending.id}`,
          title: `User update: ${pending.id}`,
          prompt: pending.message,
          driverParameters: {
            config: options.journey.legs[0]!.driverParameters.config ?? {},
          },
        }
        await base.send(session, followup)
        scenarioState.delivered.set(pending.id, {
          ...pending,
          deliveredAt: Date.now(),
          delivery: 'checkpoint-followup',
        })
        await persistScenarioEvents(session, scenarioState)
        process.stdout.write(
          `${JSON.stringify({
            kind: 'agent-lab-user-event',
            at: Date.now(),
            sessionId: session.externalId ?? session.id,
            journeyId: options.journey.id,
            eventId: pending.id,
            delivery: 'checkpoint-followup',
          })}\n`
        )
        outcome = await base.waitSettled(session, watchedRequest)
        while (outcome.kind === 'awaiting-input') {
          const resolved = await corpusRuntime.resolvePendingInteraction(session, client)
          if (!resolved) break
          outcome = await base.waitSettled(session, watchedRequest)
        }
        outcome = await projectNativeExecutionOutcome(outcome)
      }
      if (outcome.kind === 'settled') {
        if (attempts.get(session.id)?.record.state !== 'settled') {
          await corpusRuntime.confirmScheduleProposal(session, client)
        }
      }
      const settledAttempt = attempts.get(session.id)
      if (outcome.kind === 'settled' && settledAttempt && options.sessionTarget?.attempt) {
        const settled: CampaignAttemptRecord = {
          ...settledAttempt.record,
          state: 'settled',
          updatedAt: Date.now(),
        }
        await writeCampaignAttempt(options.sessionTarget.attempt.path, settled)
        attempts.set(session.id, { ...settledAttempt, record: settled })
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
        attempts.delete(session.id)
        scenarioStates.delete(session.id)
        if (options.trial.arm) {
          const response = await client.command({ kind: 'governance_op', op: 'reset' })
          requireSuccess('governance_op reset', response)
        }
      }
    },
  }
}
