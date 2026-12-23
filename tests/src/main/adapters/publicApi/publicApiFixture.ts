import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { join } from 'node:path'

import {
  PublicApiProviderRegistry,
  type PublicApiProvider,
} from '@main/adapters/publicApi/PublicApiCapabilities'
import { PublicApiServer } from '@main/adapters/publicApi/PublicApiServer'
import {
  PublicApiGrantStore,
  type PublicApiGrantSession,
} from '@main/infrastructure/storage/PublicApiGrantStore'
import type { PublicApiScope } from '@velaros/ipc'

export function request(
  endpoint: string,
  path: string,
  options: {
    method?: string
    token?: string
    headers?: Record<string, string>
    body?: string
  } = {}
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      `${endpoint}${path}`,
      {
        method: options.method ?? 'GET',
        agent: false,
        headers: {
          ...(options.token && { Authorization: `Bearer ${options.token}` }),
          ...options.headers,
        },
      },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('error', reject)
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }))
      }
    )
    req.on('error', reject)
    req.end(options.body)
  })
}

export function serveProviders(root: string, providers: readonly PublicApiProvider[]) {
  const state = {
    api: true,
    disabled: new Set<string>(),
    denied: new Set<PublicApiScope>(),
    session: { accountId: 'first', sessionFamilyId: 'one' } as Nullable<PublicApiGrantSession>,
  }
  const registry = new PublicApiProviderRegistry(providers)
  const grants = new PublicApiGrantStore(
    join(root, 'public-api-grants.json'),
    () => state.session,
    root,
    (scopes, resources) => registry.validateGrant(scopes, resources)
  )
  const server = new PublicApiServer({
    grants,
    registry,
    port: 0,
    isApiEnabled: () => state.api,
    isFeatureEnabled: (owner) => !state.disabled.has(owner),
    hasLocalPermission: (scope) => !state.denied.has(scope),
  })
  return { server, registry, grants, state }
}
