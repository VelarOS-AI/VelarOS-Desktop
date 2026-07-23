import { isBlank, isEmpty,isNumber, isPresent, optionalWhenLazy, truncate } from '@velaros/core'
import type { TeamExecutionPhase } from '@velaros/core/types'

import { type ChatRunStatus, type ChatRuntimeState } from '@hooks/chat'
import type { MessageKey } from '@/i18n'

export type ChatStatusTone = 'idle' | 'running' | 'success' | 'warning' | 'error'

export interface ChatStatusMeta {
  label: string
  detail?: string
  tone: ChatStatusTone
}

export interface ChatNoticeMeta {
  title: string
  description: string
  tone: Exclude<ChatStatusTone, 'idle' | 'success'>
}

export interface ChatInlineNoticeMeta {
  text: string
  tone: Exclude<ChatStatusTone, 'idle' | 'success'>
}

export interface ChatInlineNoticeRuntimeSource {
  runtime: ChatRuntimeState
  liveTraceSummary?: string
}

interface ChatInlineNoticeOptions {
  liveTraceSummary?: string
  now?: number
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string
type ContextCompactionRuntime = Pick<
  ChatRuntimeState,
  'status' | 'isContextCompacting' | 'lastContextCompactionAt'
>

export const ContextCompactionVisualDurationMs = 1200

const STATUS_LABEL_KEYS: Record<ChatRunStatus, MessageKey> = {
  idle: 'status.idle',
  running: 'status.running',
  completed: 'status.completed',
  aborted: 'status.aborted',
  failed: 'status.failed',
  'awaiting-confirmation': 'status.awaitingConfirmation',
  'awaiting-input': 'status.awaitingInput',
}

const STATUS_TONES: Record<ChatRunStatus, ChatStatusTone> = {
  idle: 'idle',
  running: 'running',
  completed: 'success',
  aborted: 'warning',
  failed: 'error',
  'awaiting-confirmation': 'warning',
  'awaiting-input': 'warning',
}

const TEAM_PHASE_LABEL_KEYS: Record<TeamExecutionPhase, MessageKey> = {
  'creating-task': 'status.phaseCreatingTask',
  'collecting-context': 'status.phaseCollectingContext',
  'preparing-tools': 'status.phasePreparingTools',
  'building-prompt': 'status.phaseBuildingPrompt',
  'requesting-model': 'status.phaseRequestingModel',
  preparing: 'status.phasePreparing',
  understanding: 'status.phaseUnderstanding',
  planning: 'status.phasePlanning',
  researching: 'status.phaseResearching',
  executing: 'status.phaseExecuting',
  'executing-tool': 'status.phaseExecutingTool',
  'waiting-user-browser': 'status.phaseWaitingUserBrowser',
  'capturing-browser-screenshot': 'status.phaseCapturingBrowserScreenshot',
  verifying: 'status.phaseVerifying',
  synthesizing: 'status.phaseSynthesizing',
  'waiting-confirmation': 'status.phaseWaitingConfirmation',
  completed: 'status.phaseCompleted',
}

function getInlineTeamPhaseLabelKey(phase: TeamExecutionPhase): MessageKey {
  // 思考前不再折叠成宽泛的「准备中」：三个真实阶段（任务创建中 / 上下文整理中 / 请求中）
  // 由 TEAM_PHASE_LABEL_KEYS 直接给出（preparing-tools / building-prompt 等已并入上下文整理中）。
  return TEAM_PHASE_LABEL_KEYS[phase]
}

export function isContextCompactionVisible(
  runtime: ContextCompactionRuntime,
  now = Date.now()
): boolean {
  if (runtime.status !== 'running') return false

  if (runtime.isContextCompacting) return true

  return (
    isNumber(runtime.lastContextCompactionAt) &&
    now - runtime.lastContextCompactionAt < ContextCompactionVisualDurationMs
  )
}

function getReconnectingLabel(runtime: ChatRuntimeState, t: Translate): string {
  const attempt = runtime.connectionRetryAttempt ?? 1

  if (isPresent(runtime.connectionRetryMaxAttempts))
    return t('status.reconnecting', {
      attempt,
      count: runtime.connectionRetryMaxAttempts,
    })

  return t('status.reconnectingIndefinite', { attempt })
}

export function getChatStatusMeta(runtime: ChatRuntimeState, t: Translate): ChatStatusMeta {
  const detail = getChatStatusDetail(runtime, t)
  return {
    label: t(STATUS_LABEL_KEYS[runtime.status]),
    detail,
    tone: STATUS_TONES[runtime.status],
  }
}

function getChatStatusDetail(runtime: ChatRuntimeState, t: Translate): string | undefined {
  if (runtime.status === 'running' && isPresent(runtime.connectionRetryAttempt))
    return getReconnectingLabel(runtime, t)

  if (isContextCompactionVisible(runtime)) return t('status.contextCompacting')

  if (runtime.teamPhase) return t(TEAM_PHASE_LABEL_KEYS[runtime.teamPhase])

  switch (runtime.status) {
    case 'running':
      return optionalWhenLazy(isPresent(runtime.activeTurn), () =>
        t('status.turn', { count: runtime.activeTurn! })
      )
    case 'completed':
      return optionalWhenLazy(runtime.completedTurns, () =>
        t('status.totalTurns', { count: runtime.completedTurns })
      )
    case 'aborted':
      return t('status.stoppedRun')
    case 'awaiting-confirmation':
      return isPresent(runtime.awaitingConfirmationMessage)
        ? truncate(runtime.awaitingConfirmationMessage, 120)
        : t('status.awaitingConfirmationDescription')
    case 'awaiting-input':
      return isPresent(runtime.awaitingInputQuestion)
        ? truncate(runtime.awaitingInputQuestion, 120)
        : t('status.awaitingInputDescription')
    case 'failed':
      return isPresent(runtime.lastError)
        ? truncate(runtime.lastError, 120)
        : t('status.seeErrorInContent')
    default:
      return undefined
  }
}

export function getChatNoticeMeta(
  runtime: ChatRuntimeState,
  t: Translate
): Nullable<ChatNoticeMeta> {
  if (runtime.status === 'running' && isPresent(runtime.connectionRetryAttempt))
    return {
      title: t('status.reconnectingTitle'),
      description: isPresent(runtime.connectionRetryMaxAttempts)
        ? t('status.reconnectingDescription', {
            attempt: runtime.connectionRetryAttempt,
            count: runtime.connectionRetryMaxAttempts,
          })
        : t('status.reconnectingDescriptionIndefinite', {
            attempt: runtime.connectionRetryAttempt,
          }),
      tone: 'running',
    }

  switch (runtime.status) {
    case 'failed':
      return {
        title: t('status.failedTitle'),
        description: runtime.lastError ?? t('status.failedDescription'),
        tone: 'error',
      }
    case 'aborted':
      return {
        title: t('status.runAbortedTitle'),
        description: runtime.lastError ?? t('status.runAbortedDescription'),
        tone: 'warning',
      }
    case 'awaiting-input':
      return {
        title: t('status.awaitingInputTitle'),
        description: runtime.awaitingInputQuestion ?? t('status.awaitingInputDescription'),
        tone: 'warning',
      }
    case 'awaiting-confirmation':
      return {
        title: t('status.awaitingConfirmationTitle'),
        description:
          runtime.awaitingConfirmationMessage ?? t('status.awaitingConfirmationDescription'),
        tone: 'warning',
      }
    default:
      return null
  }
}

function buildInlineNoticeText(title: string, detail: string | undefined): string {
  const parts: string[] = []
  if (!isBlank(title)) parts.push(title)

  const detailText = detail?.trim()
  if (detailText && !isBlank(detailText)) parts.push(detailText)

  return truncate(parts.join(' · '), 140)
}

function formatRunningElapsedShort(startedAt: number, now: number, t: Translate): string {
  const elapsedSeconds = Math.max(1, Math.floor((now - startedAt) / 1000))

  if (elapsedSeconds < 60) return t('status.elapsedSeconds', { seconds: elapsedSeconds })

  const elapsedMinutes = Math.floor(elapsedSeconds / 60)
  const remainingSeconds = elapsedSeconds % 60
  if (elapsedMinutes < 60)
    return t('status.elapsedMinutesSeconds', {
      minutes: elapsedMinutes,
      seconds: remainingSeconds,
    })

  const elapsedHours = Math.floor(elapsedMinutes / 60)
  const remainingMinutes = elapsedMinutes % 60
  return t('status.elapsedHoursMinutes', { hours: elapsedHours, minutes: remainingMinutes })
}

function buildRunningInlineNoticeText(
  runtime: ChatRuntimeState,
  t: Translate,
  options?: ChatInlineNoticeOptions
): string {
  const isCompacting = isContextCompactionVisible(runtime, options?.now)
  const liveSummary = isCompacting
    ? t('status.contextCompacting')
    : options?.liveTraceSummary?.trim() || null
  const parts: string[] = []
  const appendPart = (value: LooseOptional<string>): void => {
    if (!value || isBlank(value) || parts.includes(value)) return

    parts.push(value)
  }

  appendPart(liveSummary)
  appendPart(!liveSummary && runtime.teamPhase ? t(getInlineTeamPhaseLabelKey(runtime.teamPhase)) : null)
  appendPart(
    !liveSummary && runtime.activeTurn ? t('status.turn', { count: runtime.activeTurn }) : null
  )
  appendPart(
    runtime.lastRunStartedAt
      ? formatRunningElapsedShort(runtime.lastRunStartedAt, options?.now ?? Date.now(), t)
      : null
  )

  return truncate((!isEmpty(parts) ? parts.join(' · ') : t('status.running')), 140)
}

export function getChatInlineNoticeMeta(
  runtime: ChatRuntimeState,
  t: Translate,
  options?: ChatInlineNoticeOptions
): Nullable<ChatInlineNoticeMeta> {
  if (runtime.status === 'running' && isPresent(runtime.connectionRetryAttempt))
    return {
      tone: 'running',
      text: getReconnectingLabel(runtime, t),
    }

  if (runtime.status === 'running')
    return {
      tone: 'running',
      text: buildRunningInlineNoticeText(runtime, t, options),
    }

  switch (runtime.status) {
    case 'failed':
      return {
        tone: 'error',
        text: buildInlineNoticeText(
          t('status.failedTitle'),
          runtime.lastError ?? t('status.failedDescription')
        ),
      }
    case 'aborted':
      return {
        tone: 'warning',
        text: runtime.lastError?.trim() || t('status.runAbortedDescription'),
      }
    case 'awaiting-input':
      return {
        tone: 'warning',
        text: buildInlineNoticeText(
          t('status.awaitingInputTitle'),
          runtime.awaitingInputQuestion ?? t('status.awaitingInputDescription')
        ),
      }
    case 'awaiting-confirmation':
      return {
        tone: 'warning',
        text: buildInlineNoticeText(
          t('status.awaitingConfirmationTitle'),
          runtime.awaitingConfirmationMessage ?? t('status.awaitingConfirmationDescription')
        ),
      }
    default:
      return null
  }
}
