import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'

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
    this.handleResult(IpcChannel.Account_RedeemCode, (_event, request) =>
      this.service.redeemCode(request.code)
    )
    this.handleResult(IpcChannel.Account_SubmitFeedback, (_event, input) =>
      this.service.submitFeedback(input)
    )
  }
}
