import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

import type { CloudAccountService } from './CloudAccountService'

export class CloudAccountIpc extends IpcEndpoint {
  constructor(private readonly service: CloudAccountService) {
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
    this.service.subscribeSessionInvalidated((payload) => {
      typedIpc.renderer.broadcast(IpcChannel.Account_SessionInvalidated, payload)
    })
  }
}
