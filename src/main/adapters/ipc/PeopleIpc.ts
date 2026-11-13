// 界面读取简历目录并在招募时创建人员，不暴露模板管理及人员复制接口。
import { IpcChannel } from '@velaros/ipc'

import type { PeopleServiceApi } from '../../application/services/PeopleService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

class PeopleIpc extends IpcEndpoint implements IpcAdapter {
  public constructor(
    private readonly people: Pick<PeopleServiceApi, 'list' | 'listTemplates' | 'create'>
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.People_List, () => this.people.list())
    this.handleResult(IpcChannel.People_ListTemplates, () => this.people.listTemplates())
    this.handleResult(IpcChannel.People_Create, async (_event, request) => {
      const person = await this.people.create(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      return person
    })
  }
}

export function createPeopleIpc(
  people: Pick<PeopleServiceApi, 'list' | 'listTemplates' | 'create'>
): IpcAdapter {
  return new PeopleIpc(people)
}
