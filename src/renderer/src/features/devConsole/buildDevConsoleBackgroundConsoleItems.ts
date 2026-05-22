import type { SelfIterationEventRecord } from '@shared/types'
import type { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { ChatTraceTone, TraceTurnActivitySummary } from '@utils/chat/chatTrace.utils'
import type { BackgroundConsoleItem, BackgroundConsoleTone } from '@/features/devConsole/components/BackgroundConsoleOverlay'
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
  latestTraceTurnSummary?: TraceTurnActivitySummary
  latestExternalTaskDecision: Nullable<SelfIterationExternalTaskDecision>
  isStreaming: boolean
  selfIterationEvents: readonly SelfIterationEventRecord[]
}

/** 汇总可观测运行状态，渲染为 Dev Console 后台控制台条目。 */
export function buildDevConsoleBackgroundConsoleItems(
  deps: DevConsoleBackgroundConsoleDeps,
): BackgroundConsoleItem[] {
  const items: BackgroundConsoleItem[] = []
  const t = deps.translate

  const latestTurn = deps.latestTraceTurnSummary
  if (latestTurn) {
    items.push({
      id: `dev-console.trace.turn-${latestTurn.turn ?? 'none'}-${latestTurn.timestamp}`,
      tone: deps.isStreaming && latestTurn.tone === 'running' ? 'active' : toneForTraceActivity(latestTurn.tone),
      createdAt: latestTurn.timestamp,
      label: t('devConsole.backgroundConsoleExecution'),
      title: latestTurn.title,
      summary: (toNullable(latestTurn.detail)),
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
