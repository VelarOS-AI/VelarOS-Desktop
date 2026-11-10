// 团队命令由主进程服务持有，界面只读取快照并提交明确变更。
import { IpcChannel } from '@velaros/ipc'

import type { TeamExecutionService } from '../../application/services/TeamExecutionService'
import type { TeamServiceApi } from '../../application/services/TeamService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class TeamIpc extends IpcEndpoint implements IpcAdapter {
  public constructor(
    private readonly teams: TeamServiceApi,
    private readonly execution: Pick<TeamExecutionService, 'catalog' | 'initialize'>
  ) {
    super()
  }
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Team_GetCatalog, () => this.execution.catalog())
    this.handleResult(IpcChannel.Team_Create, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.create(request)
    })
    this.handleResult(IpcChannel.Team_UpdateRules, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.updateRules(request)
    })
    this.handleResult(IpcChannel.Team_Archive, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.archive(request)
    })
    this.handleResult(IpcChannel.Team_AddMember, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.addMember(request)
    })
    this.handleResult(IpcChannel.Team_RemoveMember, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.removeMember(request)
    })
    this.handleResult(IpcChannel.Team_CreateTask, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.createTask(request)
    })
    this.handleResult(IpcChannel.Team_AssignTask, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.assignTask(request)
    })
    this.handleResult(IpcChannel.Team_DispatchTask, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.dispatchTask(request)
    })
    this.handleResult(IpcChannel.Team_ReviewTask, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.reviewTask(request)
    })
    this.handleResult(IpcChannel.Team_CancelTask, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.cancelTask(request)
    })
  }
}
export function createTeamIpc(teams: TeamServiceApi, execution: TeamExecutionService): IpcAdapter {
  return new TeamIpc(teams, execution)
}
