/** Claude Code / Codex 外部 Agent 引擎的内置 Mod 身份。运行时实现仍由 engines 子项目维护。 */
export const AgentEnginesModId = 'velaros.agent-engines' as const
const AgentEnginesModVersion = '0.1.0' as const

const AgentEnginesModPermissions = ['process:exec', 'agent:execute'] as const

const AgentEnginesAgentModManifest = Object.freeze({
  id: AgentEnginesModId,
  version: AgentEnginesModVersion,
  publisher: 'VelarOS',
  displayName: '外部 Agent 引擎',
  description: '以统一会话、审批、互斥和 WAL 恢复规则接入 Claude Code 与 Codex。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: AgentEnginesModPermissions,
  requiredAxes: [],
  contributes: {},
})

interface AgentEnginesBundledModDefinition {
  readonly id: typeof AgentEnginesModId
  readonly specifier: string
  readonly defaultEnabled: true
  readonly permissions: typeof AgentEnginesModPermissions
  readonly manifest: typeof AgentEnginesAgentModManifest
  readonly bindings: Readonly<Record<string, never>>
}

/**
 * 引擎 Mod 只持有标准身份、权限声明和生命周期边界；driver / 单驱动互斥 / WAL-first / 审批恢复
 * 继续留在 `agent/engines` 自己的源码域，不复制进 Mod 注册器。
 */
export function createAgentEnginesBundledModDefinition(): AgentEnginesBundledModDefinition {
  return Object.freeze({
    id: AgentEnginesModId,
    specifier: `bundled:${AgentEnginesModId}`,
    defaultEnabled: true,
    permissions: AgentEnginesModPermissions,
    manifest: AgentEnginesAgentModManifest,
    bindings: Object.freeze({}),
  })
}
