import { AllToolCollections, resolveToolCategoryId } from '../ToolCollections'
import type { ToolProvider, ToolProviderRegistration } from './ToolProvider'

class BuiltinToolProvider implements ToolProvider {
  readonly id = 'builtin'
  readonly kind: ToolProvider['kind'] = 'builtin'
  readonly label = 'Built-in tools'

  listTools(): ToolProviderRegistration[] {
    const registrations: ToolProviderRegistration[] = []

    for (const { categoryId, tools } of AllToolCollections) {
      for (const [name, tool] of Object.entries(tools)) {
        registrations.push({
          name,
          tool,
          categoryId: resolveToolCategoryId(name, categoryId),
        })
      }
    }

    return registrations
  }
}

export { BuiltinToolProvider }
