/** 主进程 HTTP 请求使用 Chromium 的系统代理配置，网络会话独立于页面。 */
import electron from 'electron'

import { userFacingError } from '@shared/UserFacingError'

export async function fetchThroughSystemProxy(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw userFacingError('VALIDATION', '宿主网络请求仅支持 HTTP 和 HTTPS。', {
      key: 'errors.network.unsupportedProtocol',
    })

  return electron.session
    .fromPartition('velaros-host-http', { cache: false })
    .fetch(input instanceof URL ? url.href : input, {
      ...init,
      bypassCustomProtocolHandlers: true,
    })
}
