import { canonicalCommand as toolCommand } from '@velaros-ai/host-runtime/EnvironmentManager'
export { toolCommand }
import tools from '../../../../resources/skills/tool-setup/common-tools.json'

export const commonTools = new Map(Object.entries(tools))
export function commonToolId(command: string) {
  const name = toolCommand(command)
  for (const [id, tool] of commonTools) if (tool.commands.includes(name)) return id
  return undefined
}
