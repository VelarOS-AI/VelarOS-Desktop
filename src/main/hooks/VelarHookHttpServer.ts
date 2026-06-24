import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { AppError } from '@velaros/core/error'
import type {
  VelarHookCommand,
  VelarHookEventKind,
  VelarHookEventQuery,
  VelarHookHttpEndpoint,
} from '@velaros/core/types'

import type { VelarHookCommandGateway } from './VelarHookCommandGateway'
import type { VelarHookRuntime } from './VelarHookRuntime'

interface VelarHookHttpServerOptions {
  runtime: VelarHookRuntime
  gateway: VelarHookCommandGateway
  host?: string
  port?: number
  token: string
  endpointStore?: {
    write: (record: VelarHookHttpEndpoint & { token: string; updatedAt: number }) => Promise<void>
    remove: () => Promise<void>
  }
}

const MaxRequestBodyBytes = 1024 * 1024

class VelarHookHttpServer {
  private server: Nullable<Server> = null
  private endpoint: Nullable<VelarHookHttpEndpoint> = null

  constructor(private readonly options: VelarHookHttpServerOptions) {
    if (!options.token.trim()) {
      throw new AppError('VALIDATION', 'Velar hook HTTP token is required.')
    }
  }

  public async start(): Promise<VelarHookHttpEndpoint> {
    if (this.endpoint) return this.endpoint

    const host = this.options.host ?? '127.0.0.1'
    const port = this.options.port ?? 0
    this.server = createServer((request, response) => {
      void this.handle(request, response)
    })

    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject)
      this.server?.listen(port, host, () => resolve())
    })
    const address = this.server.address() as AddressInfo
    this.endpoint = {
      host: address.address,
      port: address.port,
      url: `http://${address.address}:${address.port}`,
    }
    try {
      await this.writeEndpointFile(this.endpoint)
    } catch (error) {
      await this.stop()
      throw error
    }
    return this.endpoint
  }

  public async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.endpoint = null
    await this.removeEndpointFile()
    if (!server) return

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error)
        else resolve()
      })
    })
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'GET' && url.pathname === '/v1/hooks/health') {
        this.writeJson(response, 200, { ok: true })
        return
      }

      if (!this.isAuthorized(request)) {
        this.writeJson(response, 401, { ok: false, error: 'unauthorized' })
        return
      }

      if (request.method === 'GET' && url.pathname === '/v1/hooks/events') {
        this.writeJson(response, 200, this.options.runtime.listEvents(this.parseEventQuery(url)))
        return
      }

      if (request.method === 'POST' && url.pathname === '/v1/hooks/commands') {
        const command = (await this.readJson(request)) as VelarHookCommand
        this.writeJson(response, 200, await this.options.gateway.execute(command))
        return
      }

      this.writeJson(response, 404, { ok: false, error: 'not_found' })
    } catch (error) {
      this.writeJson(response, 400, {
        ok: false,
        error: AppError.getMessage(error),
      })
    }
  }

  private parseEventQuery(url: URL): VelarHookEventQuery {
    return {
      afterSequence: this.parseNumber(url.searchParams.get('afterSequence')),
      limit: this.parseNumber(url.searchParams.get('limit')),
      sessionId: toOptional(url.searchParams.get('sessionId')),
      workspaceContextId: toOptional(url.searchParams.get('workspaceContextId')),
      kinds: this.parseKinds(url.searchParams.get('kinds')),
    }
  }

  private parseNumber(value: Nullable<string>): number | undefined {
    if (!value) return undefined
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }

  private parseKinds(value: Nullable<string>): VelarHookEventKind[] | undefined {
    if (!value) return undefined
    const kinds = value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean) as VelarHookEventKind[]
    return kinds.length > 0 ? kinds : undefined
  }

  private isAuthorized(request: IncomingMessage): boolean {
    const auth = request.headers.authorization
    const token = request.headers['x-velar-hook-token']
    if (auth === `Bearer ${this.options.token}`) return true
    return token === this.options.token
  }

  private async readJson(request: IncomingMessage): Promise<unknown> {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MaxRequestBodyBytes) {
        throw new AppError('VALIDATION', 'request body is too large')
      }
      chunks.push(buffer)
    }
    const body = Buffer.concat(chunks).toString('utf8')
    if (body.isBlank) throw new AppError('VALIDATION', 'request body is empty')
    return JSON.parse(body)
  }

  private writeJson(response: ServerResponse, statusCode: number, body: unknown): void {
    response.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    response.end(JSON.stringify(body))
  }

  private async writeEndpointFile(endpoint: VelarHookHttpEndpoint): Promise<void> {
    if (!this.options.endpointStore) return

    await this.options.endpointStore.write({
      ...endpoint,
      token: this.options.token,
      updatedAt: Date.now(),
    })
  }

  private async removeEndpointFile(): Promise<void> {
    if (!this.options.endpointStore) return

    await this.options.endpointStore.remove()
  }
}

export { VelarHookHttpServer }
export type { VelarHookHttpServerOptions }
