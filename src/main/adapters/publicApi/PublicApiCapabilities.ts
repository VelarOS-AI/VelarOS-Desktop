import type {
  PublicApiApplication,
  PublicApiCapability,
  PublicApiGrantCatalog,
  PublicApiLabel,
  PublicApiMethod,
  PublicApiResourceDescriptor,
  PublicApiResourceOption,
  PublicApiResources,
} from '@velaros/ipc'
import { AppError } from '@velaros-ai/velaros/core/error'
import { z } from 'zod'

export const NoPublicApiBody = z.undefined()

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
  /** Pass to the resource owner to run under its queue immediately before committing. */
  recheck(): void
}
/** A synchronous projection runs with fresh grants immediately before the HTTP response. */
type PublicApiReply = void | ((view: PublicApiView) => unknown)
export interface PublicApiOperation<Input = unknown> {
  method: PublicApiMethod
  path: string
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
  segments: readonly string[]
}
export interface PublicApiMatch {
  route: RegisteredPublicApiOperation
  resourceId?: string
}

const Scope = /^[a-z][a-z0-9.-]*(?::[a-z][a-z0-9.-]*)+$/u
const ResourceKey = /^[a-z][a-z0-9.-]*$/u
const Path = /^\/v1(?:\/(?:[a-z0-9-]+|\{id\}))+$/u
function conflict(message: string): never {
  throw new AppError('CONFLICT', message)
}
function invalid(message: string): never {
  throw new AppError('VALIDATION', message)
}
function selectionFor(app: PublicApiApplication, key: string): PublicApiResources[string] {
  return Object.hasOwn(app.resources, key) ? app.resources[key] : []
}
function overlaps(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((segment, i) => segment === '{id}' || right[i] === '{id}' || segment === right[i])
  )
}

/** Constructed once by host assembly. Only metadata leaves this registry over HTTP or IPC. */
export class PublicApiProviderRegistry {
  private readonly routes = new Map<string, RegisteredPublicApiOperation>()
  private readonly resources = new Map<string, PublicApiResource>()

  public constructor(providers: readonly PublicApiProvider[]) {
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
        const { scope, method, path } = operation
        const resource = resources.find(({ key }) => key === operation.resource)
        const segments = path.split('/')
        const parameters = segments.filter((part) => part === '{id}').length
        if (
          !Scope.test(scope) ||
          !Path.test(path) ||
          parameters > 1 ||
          ((operation.resource || parameters) && !resource)
        )
          invalid(`Invalid public API declaration: ${scope} ${path}`)
        if (
          this.routes.has(scope) ||
          [...this.routes.values()].some(
            (route) => method === route.capability.method && overlaps(segments, route.segments)
          )
        )
          conflict(`Conflicting public API operation: ${scope} ${method} ${path}`)
        this.routes.set(scope, {
          capability: { scope, feature: owner, method, path, version: 1 },
          operation,
          resource,
          segments,
        })
      }
    }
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

  public match(path: string): PublicApiMatch[] {
    if (/[?#%]/u.test(path)) return []
    const parts = path.split('/')
    const result: PublicApiMatch[] = []
    for (const route of this.routes.values()) {
      if (
        parts.length !== route.segments.length ||
        !route.segments.every((segment, i) =>
          segment === '{id}' ? route.resource!.matchesId(parts[i]) : segment === parts[i]
        )
      )
        continue
      result.push({ route, resourceId: parts[route.segments.indexOf('{id}')] })
    }
    return result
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
  owner: 'open-api',
  operations: [
    {
      scope: 'capabilities:read',
      method: 'GET',
      path: '/v1/capabilities',
      input: NoPublicApiBody,
      label: { 'zh-CN': '发现可用操作', 'en-US': 'Discover capabilities' },
      handle: () => (view) => ({ capabilities: view.discover() }),
    },
  ],
}
