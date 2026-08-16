/** 网页 Agent 桥的 Mod 身份。它随 Desktop 交付、默认启用，不受云账号开放范围限制。 */
export const WebAgentBridgeModId = 'velaros.web-agent-bridge' as const
export const WebAgentBridgeModVersion = '0.8.1' as const

const WebAgentBridgeAgentModManifest = Object.freeze({
  id: WebAgentBridgeModId,
  version: WebAgentBridgeModVersion,
  publisher: 'VelarOS',
  displayName: '网页 Agent 桥',
  description: '把 ChatGPT 等网页会话连接到本机 VelarOS Kernel。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  requiredAxes: [],
  contributes: {},
})

interface WebAgentBridgeBundledModDefinition {
  readonly id: typeof WebAgentBridgeModId
  readonly specifier: string
  readonly defaultEnabled: true
  readonly manifest: typeof WebAgentBridgeAgentModManifest
  readonly bindings: Readonly<Record<string, never>>
}

/**
 * 网页桥只借 Mod 轴持有身份、分发与生命周期，不向 Agent 注册工具或提示词；实际工具契约仍由
 * ExternalAgentBridgeService 在本地 Kernel 权限边界内按会话生成。
 */
export function createWebAgentBridgeBundledModDefinition(): WebAgentBridgeBundledModDefinition {
  return Object.freeze({
    id: WebAgentBridgeModId,
    specifier: `bundled:${WebAgentBridgeModId}`,
    defaultEnabled: true,
    manifest: WebAgentBridgeAgentModManifest,
    bindings: Object.freeze({}),
  })
}
