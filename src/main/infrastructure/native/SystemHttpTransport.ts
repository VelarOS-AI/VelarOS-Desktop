import electron from 'electron'

import { SystemProxyTransport } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

/** 主进程 HTTP 请求使用独立的 Chromium 会话。 */
export const fetchThroughSystemProxy = new SystemProxyTransport(
  () => electron.session.fromPartition('velaros-host-http', { cache: false }),
  () =>
    userFacingError('VALIDATION', '宿主网络请求仅支持 HTTP 和 HTTPS。', {
      key: 'errors.network.unsupportedProtocol',
    })
).fetch
