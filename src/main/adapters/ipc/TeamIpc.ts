// 团队命令由主进程服务持有，界面只读取快照并提交明确变更。
import { IpcChannel } from '@velaros/ipc'

import type { TeamExecutionService } from '../../application/services/TeamExecutionService'
import type { TeamServiceApi } from '../../application/services/TeamService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class TeamIpc extends IpcEndpoint implements IpcAdapter {
  public constructor(
    private readonly teams: Pick<TeamServiceApi, 'create' | 'addMember'>,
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
    this.handleResult(IpcChannel.Team_AddMember, async (_event, request) => {
      await this.execution.initialize()
      return this.teams.addMember(request)
    })
  }
}
export function createTeamIpc(
  teams: Pick<TeamServiceApi, 'create' | 'addMember'>,
  execution: TeamExecutionService
): IpcAdapter {
  return new TeamIpc(teams, execution)
}
