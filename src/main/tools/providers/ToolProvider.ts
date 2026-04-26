import type {
  ToolCategoryId,
  ToolProviderDescriptor,
  ToolProviderKind,
} from '@shared/types'
import type { VelaTool } from '../ToolTypes'

type AnyVelaTool = VelaTool<any>

interface ToolProviderRegistration {
  name: string
  tool: AnyVelaTool
  categoryId: ToolCategoryId
}

interface ToolProvider {
  readonly id: string
  readonly kind: ToolProviderKind
  readonly label: string
  listTools(): Iterable<ToolProviderRegistration>
}

function describeToolProvider(
  provider: Pick<ToolProvider, 'id' | 'kind' | 'label'>,
  toolCount: number,
  enabled = true
): ToolProviderDescriptor {
  return {
    id: provider.id,
    kind: provider.kind,
    label: provider.label,
    enabled,
    toolCount,
  }
}

export { describeToolProvider }
export type { ToolProvider, ToolProviderRegistration }
