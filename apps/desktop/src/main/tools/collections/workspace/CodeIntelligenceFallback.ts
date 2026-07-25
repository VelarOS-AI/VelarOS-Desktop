import { isPlainObject } from '@velaros-ai/core'

function withCodeGraphSource(source: 'codegraph' | 'language-service', result: unknown) {
  if (isPlainObject(result)) return { source, ...(result as Record<string, unknown>) }

  return { source, result }
}

async function executeLanguageServiceAction(
  tool: { execute: (input: any, ctx: any) => Promise<unknown> },
  args: Record<string, unknown>,
  ctx: unknown
) {
  return withCodeGraphSource('language-service', await tool.execute(args, ctx))
}

export { executeLanguageServiceAction, withCodeGraphSource }
