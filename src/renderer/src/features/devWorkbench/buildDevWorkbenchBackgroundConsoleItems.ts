import type { DevWorkbenchEventRecord } from '@velaros/core/types'

import type { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { ChatTraceTone, TraceTurnActivitySummary } from '@utils/chat/chatTrace.utils'
import type {
  BackgroundConsoleItem,
  BackgroundConsoleTone,
} from '@/features/devWorkbench/components/BackgroundConsoleOverlay'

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

function toneForEvent(kind: DevWorkbenchEventRecord['kind']): BackgroundConsoleTone {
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

function labelForEventKind(kind: DevWorkbenchEventRecord['kind'], translate: Translate): string {
  switch (kind) {
    case 'verification':
      return translate('devWorkbench.backgroundConsoleVerification')
    case 'resume':
      return translate('devWorkbench.backgroundConsoleResume')
    case 'error':
      return translate('devWorkbench.backgroundConsoleError')
    case 'abort':
      return translate('devWorkbench.backgroundConsoleStop')
    case 'status':
      return translate('devWorkbench.backgroundConsoleStage')
    case 'chat-dispatched':
    case 'user-command':
    case 'created':
      return translate('devWorkbench.backgroundConsoleExecution')
    case 'trace':
    default:
      return translate('devWorkbench.backgroundConsoleLedger')
  }
}

export interface DevWorkbenchBackgroundConsoleDeps {
  translate: Translate
  latestTraceTurnSummary?: TraceTurnActivitySummary
  isStreaming: boolean
  devWorkbenchEvents: readonly DevWorkbenchEventRecord[]
}

/** 汇总可观测运行状态，渲染为开发工作台后台控制台条目。 */
export function buildDevWorkbenchBackgroundConsoleItems(
  deps: DevWorkbenchBackgroundConsoleDeps
): BackgroundConsoleItem[] {
  const items: BackgroundConsoleItem[] = []
  const t = deps.translate

  const latestTurn = deps.latestTraceTurnSummary
  if (latestTurn) {
    items.push({
      id: `dev-workbench.trace.turn-${latestTurn.turn ?? 'none'}-${latestTurn.timestamp}`,
      tone:
        deps.isStreaming && latestTurn.tone === 'running'
          ? 'active'
          : toneForTraceActivity(latestTurn.tone),
      createdAt: latestTurn.timestamp,
      label: t('devWorkbench.backgroundConsoleExecution'),
      title: latestTurn.title,
      summary: toNullable(latestTurn.detail),
    })
  }

  const ledgerRows = deps.devWorkbenchEvents
    .map(
      (event): BackgroundConsoleItem => ({
        id: `ledger:${event.id}`,
        tone: toneForEvent(event.kind),
        createdAt: event.createdAt,
        label: labelForEventKind(event.kind, t),
        title: event.title,
        summary: event.summary,
      })
    )
    .sort((a, b) => b.createdAt - a.createdAt)

  return [...items, ...ledgerRows]
}
