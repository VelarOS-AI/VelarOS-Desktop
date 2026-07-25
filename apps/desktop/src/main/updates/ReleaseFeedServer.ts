import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type {
  CurrentSoftwareReleaseArtifact,
  ResolvedSoftwareReleaseCatalog,
  SoftwareReleaseSource,
} from './ReleaseSource'

const LoopbackHost = '127.0.0.1'

function canonicalUpdateMetadataName(platform: string): Nullable<string> {
  switch (platform) {
    case 'darwin':
      return 'latest-mac.yml'
    case 'win32':
      return 'latest.yml'
    case 'linux':
      return 'latest-linux.yml'
    default:
      return null
  }
}

/**
 * electron-updater 的通用更新源要求元数据与更新包位于同一目录。
 * Cloud 正式协议按产物编号下载，因此在主进程内用不可猜测的令牌临时映射成本机回环更新源；
 * 渲染进程、外网和 GitHub 都拿不到 Cloud 会话凭据。
 */
export class ReleaseFeedServer {
  readonly #log = Log.tag('ReleaseFeedServer')
  readonly #token = randomBytes(32).toString('hex')
  readonly #artifactsByName: ReadonlyMap<string, CurrentSoftwareReleaseArtifact>
  #server: Nullable<Server> = null

  public constructor(
    private readonly source: SoftwareReleaseSource,
    private readonly releases: ResolvedSoftwareReleaseCatalog
  ) {
    const artifactsByName = new Map(
      releases.catalog.artifacts.map((artifact) => [artifact.fileName, artifact])
    )
    const metadata = releases.catalog.artifacts.find(
      (artifact) => artifact.artifactRole === 'update-metadata' && artifact.format === 'yml'
    )
    const canonicalName = metadata ? canonicalUpdateMetadataName(metadata.platform) : null
    if (metadata && canonicalName) artifactsByName.set(canonicalName, metadata)
    this.#artifactsByName = artifactsByName
  }

  public async listen(): Promise<string> {
    if (this.#server) throw new AppError('INVARIANT', '更新 feed 已经启动。')

    const server = createServer((request, response) => {
      void this.#handleRequest(request, response)
    })
    this.#server = server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, LoopbackHost, () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
    const address = server.address() as AddressInfo
    return `http://${LoopbackHost}:${address.port}/${this.#token}/`
  }

  public async close(): Promise<void> {
    const server = this.#server
    this.#server = null
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  async #handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        this.#finish(response, 405)
        return
      }
      if (request.headers.range) {
        this.#finish(response, 416)
        return
      }

      const requestUrl = new URL(request.url ?? '/', `http://${LoopbackHost}`)
      const prefix = `/${this.#token}/`
      if (!requestUrl.pathname.startsWith(prefix)) {
        this.#finish(response, 404)
        return
      }
      const encodedName = requestUrl.pathname.slice(prefix.length)
      if (!encodedName || encodedName.includes('/')) {
        this.#finish(response, 404)
        return
      }
      const fileName = decodeURIComponent(encodedName)
      const artifact = this.#artifactsByName.get(fileName)
      if (!artifact) {
        this.#finish(response, 404)
        return
      }

      response.setHeader('Cache-Control', 'private, no-store')
      response.setHeader('Content-Type', this.#contentType(artifact))
      response.setHeader('Content-Length', String(artifact.sizeBytes))
      response.setHeader('X-Content-Type-Options', 'nosniff')
      if (request.method === 'HEAD') {
        response.statusCode = 200
        response.end()
        return
      }

      const abort = new AbortController()
      request.once('aborted', () => abort.abort())
      const upstream = await this.source.fetchSoftwareReleaseArtifact(
        {
          baseUrl: this.releases.baseUrl,
          downloadPath: artifact.downloadPath,
          channel: this.releases.catalog.channel,
        },
        { signal: abort.signal }
      )
      if (!upstream.body) throw new AppError('NETWORK', '更新产物响应为空。')

      response.statusCode = 200
      if (artifact.format === 'yml') {
        const body = Buffer.from(await upstream.arrayBuffer())
        const digest = createHash('sha256').update(body).digest('hex')
        if (body.byteLength !== artifact.sizeBytes || digest !== artifact.sha256) {
          throw new AppError('SECURITY', '更新元数据与已验证目录不一致。')
        }
        response.end(body)
        return
      }
      const stream = Readable.fromWeb(upstream.body as never)
      stream.once('error', (error) => {
        this.#log.caught('release feed stream failed', error)
        response.destroy(error instanceof Error ? error : undefined)
      })
      stream.pipe(response)
    } catch (error) {
      this.#log.caught('release feed request failed', error)
      if (!response.headersSent) this.#finish(response, 502)
      else response.destroy(error instanceof Error ? error : undefined)
    }
  }

  #finish(response: ServerResponse, statusCode: number): void {
    response.statusCode = statusCode
    response.setHeader('Cache-Control', 'private, no-store')
    response.setHeader('Content-Length', '0')
    response.end()
  }

  #contentType(artifact: CurrentSoftwareReleaseArtifact): string {
    switch (artifact.format) {
      case 'yml':
        return 'text/yaml; charset=utf-8'
      case 'zip':
        return 'application/zip'
      default:
        return 'application/octet-stream'
    }
  }
}
