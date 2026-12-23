import { IpcChannel } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { PublicApiGrantStore } from '../../infrastructure/storage/PublicApiGrantStore'
import type { PublicApiServer } from '../publicApi/PublicApiServer'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

interface PublicApiIpcOptions {
  grants: Pick<PublicApiGrantStore, 'hasSession' | 'list' | 'issue' | 'setScopes' | 'revoke'>
  server: Pick<PublicApiServer, 'endpoint' | 'catalog'>
}

/** 可信桌面设置管理授权。监听停用或启动失败时仍允许查看和撤销旧凭据。 */
class PublicApiIpc extends IpcEndpoint {
  public constructor(private readonly options: PublicApiIpcOptions) {
    super()
  }

  protected registerHandlers(): void {
    const { grants, server } = this.options
    this.handleResult(IpcChannel.PublicApi_List, () => {
      const signedIn = grants.hasSession
      return {
        endpoint: signedIn ? server.endpoint : null,
        apps: grants.list(),
        catalog: signedIn ? server.catalog : { operations: [], resources: [] },
      }
    })
    this.handleResult(IpcChannel.PublicApi_Issue, (_event, request) => {
      this.requireEndpoint()
      return grants.issue(request)
    })
    this.handleResult(IpcChannel.PublicApi_SetScopes, (_event, request) => {
      this.requireEndpoint()
      return grants.setScopes(request.appId, request.scopes, request.resources)
    })
    this.handleResult(IpcChannel.PublicApi_Revoke, (_event, appId) => grants.revoke(appId))
  }

  private requireEndpoint(): void {
    if (!this.options.server.endpoint) throw new AppError('UNAVAILABLE', 'Public API is disabled.')
  }
}

export function createPublicApiIpc(options: PublicApiIpcOptions): IpcAdapter {
  return new PublicApiIpc(options)
}
