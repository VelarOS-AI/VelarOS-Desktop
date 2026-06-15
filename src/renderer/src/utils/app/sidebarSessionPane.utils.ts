import type { ChatSession } from '@hooks/chat'
import {
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageSessionKind,
} from '@/config/pages.config'

type SidebarPaneSession = Pick<ChatSession, 'kind'>

export interface SidebarSessionPaneState<TSession extends SidebarPaneSession> {
  visible: boolean
  mode: Nullable<PageSessionKind>
  sessions: TSession[]
}

export function resolveSidebarSessionPane<TSession extends SidebarPaneSession>({
  activePageDefinition,
  pageGateContext,
  sessions,
}: {
  activePageDefinition: Pick<PageDefinition, 'devGate' | 'sessionKind'>
  pageGateContext: PageGateContext
  sessions: readonly TSession[]
}): SidebarSessionPaneState<TSession> {
  if (!isPageVisible(activePageDefinition, pageGateContext) || !activePageDefinition.sessionKind) return {
      visible: false,
      mode: null,
      sessions: [],
    }

  const mode = activePageDefinition.sessionKind
  return {
    visible: true,
    mode,
    sessions: sessions.filter((session) => session.kind === mode),
  }
}
