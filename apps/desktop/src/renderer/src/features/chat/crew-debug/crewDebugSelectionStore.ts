// 域：**crew 调试面「当前看哪一层」的模块级选择账本**（crew / instance / run / envelope 四档 scope）。
//
// **为什么是模块级单例而不是 React state**：选择要在「调试面板重挂、会话切走再切回」之间存活，
// 且有多个消费者（面板本体 + 拉快照的 hook）需要同一个真值；放进组件树意味着每个消费者各存一份，
// 回来就漂移。代价是它不随 App 卸载清空——这是刻意的（进程内诊断态，不落盘）。
//
// **分区键 = sessionId**：member=session 模型下一个会话就是一个工作区，所以没有第二级键。
import type { ChatWorkspaceCrewDebugScope } from '@velaros/ipc'

interface WorkspaceCrewDebugScopeSelection {
  sessionId: string
  scope: ChatWorkspaceCrewDebugScope
}

type WorkspaceCrewDebugScopeSelectionListener = (
  selection: WorkspaceCrewDebugScopeSelection
) => void

const DefaultWorkspaceCrewDebugScope: ChatWorkspaceCrewDebugScope = { kind: 'crew' }
const SelectedWorkspaceCrewDebugScopes = new Map<string, ChatWorkspaceCrewDebugScope>()
const WorkspaceCrewDebugScopeSelectionListeners =
  new Set<WorkspaceCrewDebugScopeSelectionListener>()

function getSelectedWorkspaceCrewDebugScope(sessionId: string): ChatWorkspaceCrewDebugScope {
  return SelectedWorkspaceCrewDebugScopes.get(sessionId) ?? DefaultWorkspaceCrewDebugScope
}

function selectWorkspaceCrewDebugScopeForSession(
  sessionId: string,
  scope: ChatWorkspaceCrewDebugScope
): void {
  SelectedWorkspaceCrewDebugScopes.set(sessionId, scope)
  const selection = { sessionId, scope }
  // 快照订阅者集合：广播前先复制，允许监听器在回调里退订（否则会在迭代中改集合）。
  for (const listener of [...WorkspaceCrewDebugScopeSelectionListeners]) listener(selection)
}

function subscribeWorkspaceCrewDebugScopeSelection(
  listener: WorkspaceCrewDebugScopeSelectionListener
): () => void {
  WorkspaceCrewDebugScopeSelectionListeners.add(listener)
  return () => {
    WorkspaceCrewDebugScopeSelectionListeners.delete(listener)
  }
}

export {
  getSelectedWorkspaceCrewDebugScope,
  selectWorkspaceCrewDebugScopeForSession,
  subscribeWorkspaceCrewDebugScopeSelection,
}
export type { WorkspaceCrewDebugScopeSelection }
