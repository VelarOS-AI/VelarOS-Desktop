import type { AgentEngineId } from '@velaros/ipc'

/**
 * 外部执行体的**界面显示名**（renderer 侧单源）。
 *
 * 权威源仍是 main 的 `descriptor.name`（探针报告与能力声明都带它下来）。这一份只服务
 * **声明还没到、但界面已经要写字**的那几处——新建 folder 的标题种子、空状态标题——它们发生在
 * 能力声明到达之前，等不到 IPC。
 *
 * `Record<AgentEngineId, …>` 是编译期穷尽的：新接一个引擎而这里没给名字当场编译红，不会退化成
 * 界面上悄悄写着另一家的名字。改这里必须同批改 descriptor 的 `name`，两处写的是同一个显示名。
 */
const AgentEngineDisplayNames: Record<AgentEngineId, string> = {
  codex: 'ChatGPT',
  'claude-code': 'Claude',
}

export function getAgentEngineDisplayName(engineId: AgentEngineId): string {
  return AgentEngineDisplayNames[engineId]
}
