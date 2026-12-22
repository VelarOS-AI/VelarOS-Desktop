import { Readable } from 'node:stream'

import electron from 'electron'

import { isArray, SystemProxyTransport } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

function hostSession(): Electron.Session {
  return electron.session.fromPartition('velaros-host-http', { cache: false })
}

/** 主进程 HTTP 请求使用独立的 Chromium 会话。 */
export const fetchThroughSystemProxy = new SystemProxyTransport(hostSession, () =>
  userFacingError('VALIDATION', '宿主网络请求仅支持 HTTP 和 HTTPS。', {
    key: 'errors.network.unsupportedProtocol',
  })
).fetch

/** Electron 的 session.fetch 在手动跳转时抛错。只读取 Cloud 第一跳，目标校验和无凭据下载由账号服务负责。 */
export async function fetchCloudArtifact(url: string, init: RequestInit): Promise<Response> {
  const { signal } = init
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const request = electron.net.request({
      url,
      session: hostSession(),
      bypassCustomProtocolHandlers: true,
      credentials: 'omit',
      redirect: 'manual',
      headers: Object.fromEntries(new Headers(init.headers)),
    })
    let stream: Nullable<Readable> = null
    const abort = (): void => {
      const error = AppError.from(signal?.reason)
      stream?.destroy(error)
      reject(error)
      request.abort()
    }
    const cleanup = (): void => signal?.removeEventListener('abort', abort)
    signal?.addEventListener('abort', abort, { once: true })
    request.on('error', (error) => {
      cleanup()
      stream?.destroy(error)
      reject(error)
    })
    request.once('redirect', (status, _method, location) => {
      cleanup()
      resolve(new Response(null, { status, headers: { Location: location } }))
      request.abort()
    })
    request.once('response', (response) => {
      // Electron 的 IncomingMessage 在运行时是 Node 可读流，类型声明只承诺事件接口。
      if (!(response instanceof Readable)) {
        cleanup()
        reject(new AppError('NETWORK', 'Invalid release response stream.'))
        request.abort()
        return
      }
      stream = response
      response.once('close', cleanup)
      response.once('aborted', () =>
        response.destroy(new AppError('NETWORK', 'Release transfer aborted.'))
      )
      const headers = new Headers()
      for (const [key, value] of Object.entries(response.headers)) {
        headers.set(key, isArray(value) ? value.join(', ') : value)
      }
      const status = response.statusCode
      if ([204, 205, 304].includes(status)) {
        response.resume()
        resolve(new Response(null, { status, headers }))
        return
      }
      const body = Readable.toWeb(response) as ReadableStream<Uint8Array>
      resolve(new Response(body, { status, headers }))
    })
    request.end()
  })
}
