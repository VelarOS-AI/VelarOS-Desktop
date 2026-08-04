export interface ToolDescriptor {
  readonly name: string
  readonly schema: Readonly<Record<string, unknown>>
}

export interface CompiledProviderRequest {
  readonly tools: readonly ToolDescriptor[]
  readonly toolChoice: string | null
  readonly aliases: Readonly<Record<string, string>>
  readonly schemaHashes: Readonly<Record<string, string>>
}

export function providerSafeName(canonicalName: string): string {
  return canonicalName.replaceAll(':', '__')
}

export function schemaDigest(schema: Readonly<Record<string, unknown>>): string {
  const source = JSON.stringify(schema)
  let hash = 2166136261
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function compileProviderRequest(input: {
  tools: readonly ToolDescriptor[]
  toolChoice: string | null
  hasProviderContextHandles: boolean
}): CompiledProviderRequest {
  const aliases = Object.fromEntries(input.tools.map((tool) => [tool.name, providerSafeName(tool.name)]))
  const tools = input.tools.map((tool) => ({ ...tool, name: aliases[tool.name]! }))
  if (
    input.hasProviderContextHandles &&
    !tools.some((tool) => tool.name === 'context:recall')
  ) {
    throw new Error('provider-visible context handles require resident context:recall tool')
  }
  const schemaHashes = Object.fromEntries(
    tools.map((tool) => [tool.name, schemaDigest(input.tools.find((item) => item.name === tool.name)?.schema ?? {})])
  )
  return { tools, toolChoice: input.toolChoice, aliases, schemaHashes }
}

export function restoreCanonicalToolName(
  providerName: string,
  _aliases: Readonly<Record<string, string>>
): string {
  return providerName
}

export function canonicalizeProviderHistory(
  names: readonly string[],
  aliases: Readonly<Record<string, string>>
): readonly string[] {
  return names.map((name) => restoreCanonicalToolName(name, aliases))
}
