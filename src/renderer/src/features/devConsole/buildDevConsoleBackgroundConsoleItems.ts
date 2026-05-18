import type { SelfIterationEventRecord, SelfIterationTargetDiagnostic, SelfIterationTargetProcessState } from '@shared/types'
import type { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { ChatTraceTone, TraceTurnActivitySummary } from '@utils/chat/chatTrace.utils'
import type { BackgroundConsoleItem, BackgroundConsoleTone } from '@/features/devConsole/components/BackgroundConsoleOverlay'
import type { ClosedLoopPreparationMessageKey } from '@/features/devConsole/models/devConsolePageState.types'
import type { SelfIterationExternalTaskDecision } from '@/features/devConsole/selfIteration/selfIterationExternalTaskDecision'

function toneForTraceActivity(tone: ChatTraceTone): BackgroundConsoleTone {
  switch (tone) {
    case 'running':
      return 'active'
    case 'neutral':
      return 'default'
    case 'success':
      return 'success'
    case 'warning':
      return 'warning'
    case 'error':
      return 'error'
    default:
      return 'default'
  }
}

type Translate = ReturnType<typeof useStableGlobalMessageTranslate>['t']

function toneForTargetStatus(status: SelfIterationTargetProcessState['status']): BackgroundConsoleTone {
  if (status === 'failed') {
    return 'error'
  }
  if (status === 'running') {
    return 'success'
  }
  if (status === 'starting' || status === 'stopping') {
    return 'active'
  }
  if (status === 'exited') {
    return 'warning'
  }
  return 'default'
}

function toneForEvent(kind: SelfIterationEventRecord['kind']): BackgroundConsoleTone {
  switch (kind) {
    case 'error':
      return 'error'
    case 'verification':
      return 'success'
    case 'resume':
      return 'active'
    case 'abort':
      return 'warning'
    case 'status':
      return 'active'
    default:
      return 'default'
  }
}

function toneForWatchdog(status: SelfIterationTargetDiagnostic['watchdog']['status']): BackgroundConsoleTone {
  switch (status) {
    case 'stale':
      return 'error'
    case 'warning':
      return 'warning'
    case 'ok':
      return 'success'
    default:
      return 'default'
  }
}

function toneForExternalTaskDecision(
  action: SelfIterationExternalTaskDecision['recommendedAction']
): BackgroundConsoleTone {
  switch (action) {
    case 'stop-passed':
      return 'success'
    case 'repair':
    case 'inspect-blocker':
      return 'warning'
    case 'provide-input':
      return 'active'
    default:
      return 'default'
  }
}

function labelForEventKind(kind: SelfIterationEventRecord['kind'], translate: Translate): string {
  switch (kind) {
    case 'verification':
      return translate('devConsole.backgroundConsoleVerification')
    case 'resume':
      return translate('devConsole.backgroundConsoleResume')
    case 'error':
      return translate('devConsole.backgroundConsoleError')
    case 'abort':
      return translate('devConsole.backgroundConsoleStop')
    case 'status':
      return translate('devConsole.backgroundConsoleStage')
    case 'chat-dispatched':
    case 'user-command':
    case 'created':
      return translate('devConsole.backgroundConsoleExecution')
    case 'trace':
    default:
      return translate('devConsole.backgroundConsoleLedger')
  }
}

export interface DevConsoleBackgroundConsoleDeps {
  translate: Translate
  closedLoopPreparationKey: Nullable<ClosedLoopPreparationMessageKey>
  activeSelfRunObjective: Nullable<string>
  targetState: Nullable<SelfIterationTargetProcessState>
  targetDiagnostic: Nullable<SelfIterationTargetDiagnostic>
  latestTraceTurnSummary?: TraceTurnActivitySummary
  latestExternalTaskDecision: Nullable<SelfIterationExternalTaskDecision>
  isStreaming: boolean
  selfIterationEvents: readonly SelfIterationEventRecord[]
  formatTargetProcessStatus: (status: string | undefined) => string
  formatTargetWatchdogStatus: (status: string | undefined) => string
}

/** Aggregate closed-loop bookkeeping into background console rows shown in Dev Console overlay. */
export function buildDevConsoleBackgroundConsoleItems(
  deps: DevConsoleBackgroundConsoleDeps,
): BackgroundConsoleItem[] {
  const items: BackgroundConsoleItem[] = []
  const now = Date.now()
  const t = deps.translate

  if (deps.closedLoopPreparationKey) {
    items.push({
      id: 'dev-console.closed-loop.prepare',
      tone: deps.isStreaming ? 'active' : 'default',
      createdAt: now,
      label: t('devConsole.backgroundConsoleActive'),
      title: t(deps.closedLoopPreparationKey),
      summary: deps.activeSelfRunObjective,
    })
  }

  const latestTurn = deps.latestTraceTurnSummary
  if (latestTurn) {
    items.push({
      id: `dev-console.trace.turn-${latestTurn.turn ?? 'none'}-${latestTurn.timestamp}`,
      tone: deps.isStreaming && latestTurn.tone === 'running' ? 'active' : toneForTraceActivity(latestTurn.tone),
      createdAt: latestTurn.timestamp,
      label: t('devConsole.backgroundConsoleExecution'),
      title: latestTurn.title,
      summary: (isPresent(latestTurn.detail) ? latestTurn.detail : null),
    })
  }

  const externalTaskDecision = deps.latestExternalTaskDecision
  if (externalTaskDecision) {
    items.push({
      id: `dev-console.external-task.${externalTaskDecision.taskId}.${externalTaskDecision.createdAt}`,
      tone: toneForExternalTaskDecision(externalTaskDecision.recommendedAction),
      createdAt: externalTaskDecision.createdAt,
      label: t('devConsole.backgroundConsoleExternalTask'),
      title: externalTaskDecision.recommendedAction,
      summary: `${externalTaskDecision.outcome} / ${externalTaskDecision.primaryCategory}: ${externalTaskDecision.summary}`,
    })
  }

  if (deps.targetState) {
    items.push({
      id: `dev-console.target.${deps.targetState.status}`,
      tone: deps.isStreaming && toneForTargetStatus(deps.targetState.status) !== 'default'
        ? 'active'
        : toneForTargetStatus(deps.targetState.status),
      createdAt: deps.targetState.updatedAt ?? deps.targetState.startedAt ?? now,
      label: t('devConsole.backgroundConsoleTarget'),
      title: deps.formatTargetProcessStatus(deps.targetState.status),
      summary: (isPresent(deps.targetState.command) ? deps.targetState.command : null),
    })
  }

  const diagnostic = deps.targetDiagnostic
  if (diagnostic) {
    items.push({
      id: `dev-console.watchdog.${diagnostic.watchdog.status}`,
      tone: toneForWatchdog(diagnostic.watchdog.status),
      createdAt: diagnostic.watchdog.generatedAt ?? diagnostic.generatedAt,
      label: t('devConsole.backgroundConsoleTarget'),
      title: deps.formatTargetWatchdogStatus(diagnostic.watchdog.status),
      summary:
        diagnostic.headline ||
        (!diagnostic.watchdog.issues.isEmpty ? diagnostic.watchdog.issues.slice(0, 2).join('; ') : null),
    })
  }

  const headerItems = items
  const ledgerRows = deps.selfIterationEvents
    .map(
      (event): BackgroundConsoleItem => ({
        id: `ledger:${event.id}`,
        tone: toneForEvent(event.kind),
        createdAt: event.createdAt,
        label: labelForEventKind(event.kind, t),
        title: event.title,
        summary: event.summary,
      }),
    )
    .sort((a, b) => b.createdAt - a.createdAt)

  return [...headerItems, ...ledgerRows]
}
