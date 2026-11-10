// 人员与模板管理复用账号归属，人员身份创建后不开放修改。
import { IpcChannel } from '@velaros/ipc'

import type { PeopleServiceApi } from '../../application/services/PeopleService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

class PeopleIpc extends IpcEndpoint implements IpcAdapter {
  public constructor(private readonly people: PeopleServiceApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.People_GetCatalog, () => this.people.catalog())
    this.handleResult(IpcChannel.People_Create, async (_event, request) => {
      const person = await this.people.create(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      return person
    })
    this.handleResult(IpcChannel.People_SaveTemplate, async (_event, request) => {
      const template = await this.people.saveTemplate(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      return template
    })
    this.handleResult(IpcChannel.People_Clone, async (_event, request) => {
      const person = await this.people.clone(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      return person
    })
  }
}

export function createPeopleIpc(people: PeopleServiceApi): IpcAdapter {
  return new PeopleIpc(people)
}
