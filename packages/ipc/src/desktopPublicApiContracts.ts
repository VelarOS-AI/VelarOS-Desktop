import type { AppLocale } from './protocol/types/system'

export type PublicApiScope = string
export type PublicApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type PublicApiLabel = Record<AppLocale, string>
export type PublicApiResources = Record<string, 'all' | string[]>

export interface PublicApiResourceOption {
  id: string
  label: PublicApiLabel
  identity?: Readonly<Record<string, string>>
}

export interface PublicApiResourceDescriptor {
  key: string
  label: PublicApiLabel
  allowAll: boolean
  /** Present for host-enumerated choices. An empty list offers no grants. */
  options?: readonly PublicApiResourceOption[]
}

export interface PublicApiCapability {
  scope: PublicApiScope
  feature: string
  method: PublicApiMethod
  path: string
  version: 1
}

export interface PublicApiGrantCatalog {
  operations: readonly (PublicApiCapability & {
    label: PublicApiLabel
    resource?: string
  })[]
  resources: readonly PublicApiResourceDescriptor[]
}

export interface PublicApiSetScopesRequest {
  appId: string
  scopes: PublicApiScope[]
  /** Absent on issue means no resources. On edit, omission preserves the map and {} clears it. */
  resources?: PublicApiResources
}
export interface PublicApiIssueRequest extends PublicApiSetScopesRequest {
  name: string
}
export interface PublicApiApplication extends PublicApiIssueRequest {
  resources: PublicApiResources
}
export interface PublicApiSnapshot {
  endpoint: Nullable<string>
  apps: PublicApiApplication[]
  catalog: PublicApiGrantCatalog
}
export interface PublicApiIssueResult {
  app: PublicApiApplication
  token: string
}
