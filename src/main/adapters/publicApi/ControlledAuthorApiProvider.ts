import type { PublicApiLabel } from '@velaros/ipc'
import { AppError } from '@velaros-ai/velaros/core/error'
import { z } from 'zod'
import { AuthorDistributionId } from '../../domain/rules/PluginRules'
import {
  discoveryProvider,
  type PublicApiOperation,
  type PublicApiProvider,
} from './PublicApiCapabilities'

export interface ControlledAuthorApiBinding {
  readonly featureId: string
  readonly version: string
  readonly generation: string
  readonly operation: string
  readonly label: PublicApiLabel
}
/** Host-owned snapshot of active, controlled-distribution packages and their own declared operations. */
export interface ControlledAuthorApiSource {
  list(): readonly ControlledAuthorApiBinding[]
  invoke(
    binding: ControlledAuthorApiBinding,
    input: unknown,
    beforeCommit: () => void
  ): Promise<unknown>
}

function resources(source: ControlledAuthorApiSource): Map<string, ControlledAuthorApiBinding> {
  const result = new Map<string, ControlledAuthorApiBinding>()
  const generations = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const binding of source.list()) {
    const { featureId, version, generation, operation } = binding
    if (!AuthorDistributionId.safeParse(featureId).success || !version || !generation || !operation)
      continue
    const active = JSON.stringify([version, generation])
    const id = Buffer.from(JSON.stringify([featureId, version, generation, operation])).toString(
      'base64url'
    )
    if (result.has(id) || (generations.has(featureId) && generations.get(featureId) !== active))
      ambiguous.add(featureId)
    generations.set(featureId, active)
    result.set(id, { featureId, version, generation, operation, label: binding.label })
  }
  for (const [id, binding] of result) if (ambiguous.has(binding.featureId)) result.delete(id)
  return result
}
const Input = z.strictObject({ input: z.json() })

export function mcpHostProvider(source?: ControlledAuthorApiSource): PublicApiProvider {
  if (!source) return discoveryProvider
  const key = 'feature-operations'
  const invoke: PublicApiOperation<z.infer<typeof Input>> = {
    mcp: {
      name: 'velaros_invoke_feature',
      readOnly: true,
      description:
        'Invoke an authorized Feature operation by ID from velaros_capabilities. Supply its JSON input or null.',
    },
    scope: 'feature-operations:invoke',
    byId: true,
    resource: key,
    input: Input,
    label: {
      'zh-CN': '调用已授权的 Feature 操作',
      'en-US': 'Invoke authorized Feature operations',
    },
    async handle({ resourceId, recheck }, { input }) {
      const binding = resources(source).get(resourceId!)
      if (!binding) throw new AppError('PERMISSION', 'Feature operation is no longer available.')
      const value = await source.invoke(binding, input, recheck)
      return () => value
    },
  }
  return {
    ...discoveryProvider,
    resources: [
      {
        key,
        allowAll: false,
        label: {
          'zh-CN': '已安装的 Feature 操作',
          'en-US': 'Installed Feature operations',
        },
        matchesId: (id) => /^[A-Za-z0-9_-]+$/u.test(id),
        options: () =>
          Array.from(
            resources(source),
            ([id, { label, featureId, version, generation, operation }]) => ({
              id,
              label,
              identity: { featureId, version, generation, operation },
            })
          ),
      },
    ],
    operations: [...discoveryProvider.operations, invoke],
  }
}
