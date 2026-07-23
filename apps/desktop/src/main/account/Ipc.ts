import { BrowserWindow } from 'electron'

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
    this.handleResult(IpcChannel.Account_GetBenefits, () => this.service.getBenefits())
    this.handleResult(IpcChannel.Account_GetModelPricing, () => this.service.getModelPricing())
    this.handleResult(IpcChannel.Account_GetModelBilling, (_event, query) =>
      this.service.getModelBilling(query)
    )
    this.handleResult(IpcChannel.Account_UpdateManagedModelTier, (_event, tier) =>
      this.service.updateManagedModelTier(tier)
    )
    this.handleResult(IpcChannel.Account_RedeemCode, (_event, request) =>
      this.service.redeemCode(request.code)
    )
    this.handleResult(IpcChannel.Account_SubmitFeedback, (_event, input) =>
      this.service.submitFeedback(input)
    )
    this.handleResult(IpcChannel.Account_AskSupport, (_event, input) =>
      this.service.askSupport(input)
    )
    this.handleResult(IpcChannel.Account_OpenWebsitePage, (_event, target) =>
      this.service.openWebsitePage(target)
    )
    this.handleResult(IpcChannel.Account_OpenAccountPage, (_event, target) =>
      this.service.openAccountPage(target)
    )
    this.service.subscribeSessionInvalidated((payload) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          typedIpc.renderer.send(
            window.webContents,
            IpcChannel.Account_SessionInvalidated,
            payload
          )
        }
      }
    })
  }
}
