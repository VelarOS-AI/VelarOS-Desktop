import type { CliProbeTarget } from '@main/ports/cli'

interface CliConnectorSetupCommand {
  label: string
  command: string
  platforms?: readonly NodeJS.Platform[]
}

export interface CliConnectorSetupDeclaration {
  title: string
  description?: string
  commands?: readonly CliConnectorSetupCommand[]
  documentationUrl?: string
  nextSteps?: readonly string[]
}

interface CliConnectorSetup {
  install?: CliConnectorSetupDeclaration
  auth?: CliConnectorSetupDeclaration
}

/** CLI Connectors Mod 的领域定义；Host 公共端口不认识名称、工具或安装市场。 */
export interface CliConnectorDefinition extends CliProbeTarget {
  name: string
  toolName: string
  description?: string
  defaultArgs?: readonly string[]
  setup?: CliConnectorSetup
  capabilities?: readonly string[]
}
