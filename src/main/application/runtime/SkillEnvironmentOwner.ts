import type { SkillEnvironmentLease, SkillRegistryApi } from '@velaros-ai/capabilities/skills'
import { Log } from '@velaros-ai/velaros/core'

import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'

/** 会话结束后，仍在运行或状态未知的后台任务继续持有依赖文件。 */
export class SkillEnvironmentOwner {
  private readonly log = Log.tag('SkillEnvironmentOwner')
  private released = false
  private unsubscribe?: () => void
  private checking: Promise<void> = Promise.resolve()

  public constructor(
    private readonly lease: SkillEnvironmentLease,
    private readonly skills: Pick<SkillRegistryApi, 'collect'>,
    private readonly shells: Pick<
      ShellHostRegistryApi,
      'listBackgroundTasks' | 'addBackgroundTasksListener'
    >,
    private readonly sessionId: string
  ) {}

  /** 注册起停通知之后核对任务，避免检查和订阅之间丢失退出事件。 */
  public async release(): Promise<void> {
    if (this.released) return
    this.unsubscribe ??= this.shells.addBackgroundTasksListener((change) => {
      if (change.sessionId === this.sessionId) return this.check()
    })
    await this.check()
  }

  private check(): Promise<void> {
    this.checking = this.checking
      .then(async () => {
        if (this.released) return
        const tasks = await this.shells.listBackgroundTasks({ sessionId: this.sessionId })
        if (tasks.some((task) => task.status !== 'exited' || task.cleanupIncomplete)) return
        await this.lease.release()
        this.released = true
        this.unsubscribe?.()
        this.unsubscribe = undefined
        await this.skills.collect()
      })
      .catch((error) => {
        // 核对或释放失败时保留租约；下一次任务事件或应用启动继续回收。
        this.log.warn('Skill 环境释放尚未完成', { sessionId: this.sessionId, error })
      })
    return this.checking
  }
}
