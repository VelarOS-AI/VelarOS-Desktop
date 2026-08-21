import { runCliCommand } from '@main/ports/cli'

import { DEFAULT_CLI_CONNECTORS } from './main/builtins'
import { buildCliConnectorTools } from './main/tools/CliConnectorTools'
import { CliConnectorsModId, CliConnectorsModVersion } from './identity'

export { CliConnectorsModId, CliConnectorsModVersion } from './identity'

const CliConnectorTools = Object.freeze(
  buildCliConnectorTools(DEFAULT_CLI_CONNECTORS, runCliCommand)
)

const CliConnectorsAgentModManifest = Object.freeze({
  id: CliConnectorsModId,
  version: CliConnectorsModVersion,
  publisher: 'VelarOS',
  displayName: 'CLI Connectors',
  description: '以受控 argv、状态探针和安装引导接入 GitHub、Lark 与 Gmail CLI。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['process:exec', 'network'],
  requiredAxes: ['tools'],
  contributes: {
    tools: Object.keys(CliConnectorTools).map((name) => ({
      name,
      categoryId: 'system-execution',
      availableInSpaces: ['system'],
    })),
  },
})

export function createCliConnectorsBundledModDefinition() {
  return Object.freeze({
    id: CliConnectorsModId,
    specifier: `bundled:${CliConnectorsModId}`,
    defaultEnabled: true,
    permissions: CliConnectorsAgentModManifest.permissions,
    manifest: CliConnectorsAgentModManifest,
    bindings: Object.freeze({ tools: CliConnectorTools }),
  })
}

export { CliConnectorsAgentModManifest, CliConnectorTools }
