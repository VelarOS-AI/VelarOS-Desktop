// 人才库读取、创建简历与招募使用独立 IPC。
import { IpcChannel } from '@velaros/ipc'

import type { FeatureActivation } from '../../application/runtime/BuiltinFeatureAccess'
import type { PeopleServiceApi } from '../../application/services/PeopleService'

import { BuiltinFeatureIpc } from './BuiltinFeatureIpc'
import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

type PeopleIpcService = Pick<
  PeopleServiceApi,
  | 'list'
  | 'listTemplates'
  | 'listImportedTemplates'
  | 'importTemplate'
  | 'create'
  | 'clone'
  | 'update'
  | 'remove'
  | 'skills'
>

class PeopleIpc extends IpcEndpoint implements IpcAdapter {
  public constructor(private readonly people: PeopleIpcService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.People_List, () => this.people.list())
    this.handleResult(IpcChannel.People_ListTemplates, () => this.people.listTemplates())
    this.handleResult(IpcChannel.People_ListImportedTemplates, () =>
      this.people.listImportedTemplates()
    )
    this.handleResult(IpcChannel.People_ImportTemplate, (_event, request) =>
      this.people.importTemplate(request)
    )
    this.handleResult(IpcChannel.People_Skills, (_event, personId) => this.people.skills(personId))
    this.handleResult(IpcChannel.People_Clone, async (_event, request) => {
      const person = await this.people.clone(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      return person
    })
    this.handleResult(IpcChannel.People_Update, async (_event, request) => {
      const person = await this.people.update(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      return person
    })
    this.handleResult(IpcChannel.People_Delete, async (_event, request) => {
      await this.people.remove(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, { removedPersonId: request.personId })
    })
    this.handleResult(IpcChannel.People_Create, async (_event, request) => {
      const person = await this.people.create(request)
      typedIpc.renderer.broadcast(IpcChannel.People_Changed, undefined)
      return person
    })
  }
}

export function createPeopleIpc(people: PeopleIpcService, features: FeatureActivation): IpcAdapter {
  return new BuiltinFeatureIpc('people', features, new PeopleIpc(people))
}
