import { IpcChannel } from '@velaros/ipc'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { SkillRegistryApi } from '@velaros-ai/velaros/skills'

import { type IpcAdapter, IpcEndpoint, typedIpc } from './'

/** 安装与权限变更复用唯一注册处；关闭应用时取消尚未发布的安装。 */
class SkillIpc extends IpcEndpoint implements IpcAdapter {
  private readonly pending = new Map<string, AbortController>()

  public constructor(private readonly skills: SkillRegistryApi) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Skills_List, () => this.skills.list())
    this.handleResult(IpcChannel.Skills_Install, async (_event, request) => {
      if (this.pending.has(request.requestId))
        throw new AppError('CONFLICT', 'Skill installation is already running')
      const controller = new AbortController()
      this.pending.set(request.requestId, controller)
      try {
        const result = await this.skills.install(request, controller.signal)
        await this.collect()
        typedIpc.renderer.broadcast(IpcChannel.Skills_Changed, undefined)
        return result
      } finally {
        this.pending.delete(request.requestId)
      }
    })
    this.handleResult(IpcChannel.Skills_CancelInstall, (_event, request) => {
      this.pending.get(request.requestId)?.abort()
    })
    this.handleResult(IpcChannel.Skills_Configure, async (_event, request) => {
      const result = await this.skills.configure(request.name, request)
      typedIpc.renderer.broadcast(IpcChannel.Skills_Changed, undefined)
      return result
    })
    this.handleResult(IpcChannel.Skills_Remove, async (_event, request) => {
      await this.skills.remove(request.name)
      await this.collect()
      typedIpc.renderer.broadcast(IpcChannel.Skills_Changed, undefined)
    })
    this.onRelease(() => {
      for (const controller of this.pending.values()) controller.abort()
      this.pending.clear()
    })
  }
  private async collect(): Promise<void> {
    try {
      await this.skills.collect()
    } catch (error) {
      Log.tag('SkillIpc').warn('Skill 变更已保存，文件回收待下次重试', error)
    }
  }
}

/** Skill IPC 的注册和释放由应用统一管理。 */
export function createSkillIpc(skills: SkillRegistryApi): IpcAdapter {
  return new SkillIpc(skills)
}
