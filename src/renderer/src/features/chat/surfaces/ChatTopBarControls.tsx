// 顶部仅展示执行控制和当前会话资源，不提供旧工作区类型创建入口。
import type { ReactElement } from 'react'

import { ExecutionResourcesControl } from '@/features/people/ExecutionResourcesControl'

import { ChatTopBarOverflowMenu } from './ChatTopBarOverflowMenu'

interface ChatTopBarControlsProps {
  currentSession: { id: string }
  enabled: boolean
  region: 'actions' | 'dock'
  sessionStarted: boolean
  debugOpen?: boolean
  onToggleDebugPane?: (open: boolean) => void
}

export function ChatTopBarControls({
  currentSession,
  enabled,
  region,
  sessionStarted,
  debugOpen = false,
  onToggleDebugPane,
}: ChatTopBarControlsProps): Nullable<ReactElement> {
  if (!enabled) return null
  return region === 'actions' ? (
    <ChatTopBarOverflowMenu
      sessionId={currentSession.id}
      sessionStarted={sessionStarted}
      debugOpen={debugOpen}
      onToggleDebugPane={onToggleDebugPane}
    />
  ) : (
    <ExecutionResourcesControl sessionId={currentSession.id} />
  )
}
