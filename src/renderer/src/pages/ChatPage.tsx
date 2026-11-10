// 普通工作区路由只组合启动入口和共用执行工作台。
import type { ReactElement } from 'react'

import {
  ExecutionWorkbench,
  type ExecutionWorkbenchProps,
} from '@/features/workbench/ExecutionWorkbench'
import { WorkspaceStartSurface } from '@/features/workspace/WorkspaceLauncher'
import { getDisplayedChatSession, useChatStore } from '@/hooks/chat/runtime/models/chatStore'

export default function ChatPage(props: ExecutionWorkbenchProps): ReactElement {
  const personId = useChatStore((state) => getDisplayedChatSession(state).personId)
  return personId !== undefined ? <ExecutionWorkbench {...props} /> : <WorkspaceStartSurface />
}
