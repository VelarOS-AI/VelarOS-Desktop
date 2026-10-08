import { IpcChannel } from '@velaros/ipc'

import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'

import { type IpcAdapter } from './IpcEndpoint'
import { IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

class CloudAccountIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly service: CloudAccountServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Account_SignIn, (_event, request) =>
      this.service.signIn(request.email, request.password)
    )
    this.handleResult(IpcChannel.Account_SignInGoogle, () => this.service.signInWithGoogle())
    this.handleResult(IpcChannel.Account_SignOut, () => this.service.signOut())
    this.handleResult(IpcChannel.Account_GetSnapshot, () => this.service.getSnapshot())
    this.handleResult(IpcChannel.Account_GetRewards, () => this.service.getRewards())
    this.handleResult(IpcChannel.Account_GetPublicModelCostCatalog, () =>
      this.service.getPublicModelCostCatalog()
    )
    this.handleResult(IpcChannel.Account_UpdateManagedModelSelection, (_event, model) =>
      this.service.updateManagedModelSelection(model)
    )
    this.handleResult(IpcChannel.Account_SubmitFeedback, (_event, input) =>
      this.service.submitFeedback(input)
    )
    this.handleResult(IpcChannel.Account_OpenWebsitePage, (_event, target) =>
      this.service.openWebsitePage(target)
    )
    this.handleResult(IpcChannel.Account_OpenAccountPage, (_event, target) =>
      this.service.openAccountPage(target)
    )
    this.onRelease(
      this.service.subscribeSessionInvalidated((payload) => {
        typedIpc.renderer.broadcast(IpcChannel.Account_SessionInvalidated, payload)
      })
    )
  }
}

/** 将账号服务接到 Electron IPC；释放时回收请求处理器与会话订阅。 */
export function createCloudAccountIpc(service: CloudAccountServiceApi): IpcAdapter {
  return new CloudAccountIpc(service)
}
