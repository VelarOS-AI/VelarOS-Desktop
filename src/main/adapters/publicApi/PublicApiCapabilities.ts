import type {
  PublicApiApplication,
  PublicApiCapability,
  PublicApiGrantCatalog,
  PublicApiLabel,
  PublicApiResourceDescriptor,
  PublicApiResourceOption,
  PublicApiResources,
} from '@velaros/ipc'
import { AppError } from '@velaros-ai/velaros/core/error'
import { z } from 'zod'

export const NoToolArguments = z.strictObject({})

type PublicApiResource = Omit<PublicApiResourceDescriptor, 'options'> & {
  matchesId(id: string): boolean
} & (
    | { owns(id: string): boolean; options?: never }
    | { options(): readonly PublicApiResourceOption[]; owns?: never }
  )
interface PublicApiView {
  allows(id: string): boolean
  discover(): readonly (PublicApiCapability & {
    options?: readonly PublicApiResourceOption[]
  })[]
}
interface PublicApiCall {
  readonly resourceId?: string
  /** 资源所有者在写入队列中提交前再次检查授权。 */
  recheck(): void
}
/** 响应发出前，用最新授权同步筛选可见数据。 */
type PublicApiReply = void | ((view: PublicApiView) => unknown)
export interface PublicApiOperation<Input = unknown> {
  mcp: { name: string; description: string; readOnly?: boolean }
  byId?: boolean
  scope: string
  label: PublicApiLabel
  resource?: string
  input: z.ZodType<Input>
  handle(call: PublicApiCall, input: Input): PublicApiReply | Promise<PublicApiReply>
}
export interface PublicApiProvider {
  owner: string
  resources?: readonly PublicApiResource[]
  operations: readonly PublicApiOperation[]
}

export interface RegisteredPublicApiOperation {
  capability: PublicApiCapability
  operation: PublicApiOperation
  resource?: PublicApiResource
}
export interface PublicApiMatch {
  route: RegisteredPublicApiOperation
  resourceId?: string
}

const Scope = /^[a-z][a-z0-9.-]*(?::[a-z][a-z0-9.-]*)+$/u
const ResourceKey = /^[a-z][a-z0-9.-]*$/u
function conflict(message: string): never {
  throw new AppError('CONFLICT', message)
}
function invalid(message: string): never {
  throw new AppError('VALIDATION', message)
}
function selectionFor(app: PublicApiApplication, key: string): PublicApiResources[string] {
  return Object.hasOwn(app.resources, key) ? app.resources[key] : []
}
/** 宿主统一装配，MCP 和 IPC 只公开注册元数据。 */
export class PublicApiProviderRegistry {
  private readonly routes = new Map<string, RegisteredPublicApiOperation>()
  private readonly resources = new Map<string, PublicApiResource>()

  public constructor(providers: readonly PublicApiProvider[]) {
    const tools = new Set<string>()
    const owners = new Set<string>()
    for (const { owner, resources = [], operations } of providers) {
      if (!owner.trim()) invalid('Public API provider has no owner')
      if (owners.has(owner)) conflict(`Duplicate public API provider: ${owner}`)
      owners.add(owner)
      for (const resource of resources) {
        if (!ResourceKey.test(resource.key)) invalid(`Invalid resource key: ${resource.key}`)
        if (this.resources.has(resource.key))
          conflict(`Duplicate public API resource: ${resource.key}`)
        this.resources.set(resource.key, resource)
      }
      for (const operation of operations) {
        const { scope, mcp } = operation
        const resource = resources.find(({ key }) => key === operation.resource)
        if (
          !Scope.test(scope) ||
          !/^[a-zA-Z0-9_.-]+$/u.test(mcp.name) ||
          ((operation.resource || operation.byId) && !resource) ||
          !(operation.input instanceof z.ZodObject) ||
          (operation.byId && Object.hasOwn(operation.input.shape, 'id'))
        )
          invalid(`Invalid MCP declaration: ${scope}`)
        if (tools.has(mcp.name) || this.routes.has(scope))
          conflict(`Duplicate MCP tool or scope: ${mcp.name}`)
        tools.add(mcp.name)
        this.routes.set(scope, {
          capability: { scope, feature: owner, tool: mcp.name },
          operation,
          resource,
        })
      }
    }
  }

  public mcpRoutes(): RegisteredPublicApiOperation[] {
    return [...this.routes.values()]
  }

  public get catalog(): PublicApiGrantCatalog {
    return {
      operations: [...this.routes.values()].map(({ capability, operation }) => ({
        ...capability,
        label: operation.label,
        resource: operation.resource,
      })),
      resources: [...this.resources.values()].map(({ key, label, allowAll, options }) => ({
        key,
        label,
        allowAll,
        options: options?.(),
      })),
    }
  }

  public validateGrant(scopes: readonly string[], grants: PublicApiResources): void {
    for (const scope of scopes)
      if (!this.routes.has(scope)) invalid(`Unknown public API scope: ${scope}`)
    for (const [key, ids] of Object.entries(grants)) {
      const resource = this.resources.get(key)
      if (!resource) invalid(`Unknown public API resource: ${key}`)
      if (ids === 'all') {
        if (!resource.allowAll) invalid(`Resource ${key} requires individual grants`)
      } else {
        const available = resource.options && new Set(resource.options().map((option) => option.id))
        if (!ids.every((id) => resource.matchesId(id) && (!available || available.has(id))))
          invalid(`Invalid ${key} resource selection`)
      }
    }
  }

  public discover(
    app: PublicApiApplication,
    enabled: (route: RegisteredPublicApiOperation) => boolean
  ): ReturnType<PublicApiView['discover']> {
    return [...this.routes.values()].filter(enabled).map(({ capability, resource }) => {
      if (!resource?.options) return capability
      const selection = selectionFor(app, resource.key)
      const selected = new Set(selection === 'all' ? [] : selection)
      const all = selection === 'all' && resource.allowAll
      return {
        ...capability,
        options: resource
          .options()
          .filter(({ id }) => (all || selected.has(id)) && resource.matchesId(id)),
      }
    })
  }

  public allows(app: PublicApiApplication, resource: PublicApiResource, id: string): boolean {
    const selected = selectionFor(app, resource.key)
    return (
      (selected === 'all' ? resource.allowAll : selected.includes(id)) &&
      resource.matchesId(id) &&
      (resource.options ? resource.options().some((option) => option.id === id) : resource.owns(id))
    )
  }
}

export const discoveryProvider: PublicApiProvider = {
  owner: 'mcp-server',
  operations: [
    {
      mcp: {
        name: 'velaros_capabilities',
        readOnly: true,
        description: 'List permitted operations and authorized Feature operation IDs.',
      },
      scope: 'capabilities:read',
      input: NoToolArguments,
      label: { 'zh-CN': '发现可用操作', 'en-US': 'Discover capabilities' },
      handle: () => (view) => ({ capabilities: view.discover() }),
    },
  ],
}
