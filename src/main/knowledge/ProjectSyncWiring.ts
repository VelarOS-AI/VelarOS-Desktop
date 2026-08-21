import type { WorkspaceRootService } from '@mods/project/main/domain'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type { KnowledgeService } from './Service'

const log = Log.tag('knowledge-project-sync')

/**
 * 项目打开 → 知识索引增量同步。
 *
 * ## 为什么需要它
 *
 * `knowledge:search` 在没人先同步过的工作区里恒为空。这不是 bug，是「谁来建索引」这个问题
 * 一直没有答案：设置页没有入口、生命周期上没有挂钩，只剩模型自己先想到调 `knowledge:sync`
 * ——一个只有读过实现才知道的仪式。结果是整个文档/向量栈在默认路径上从没被用过。
 *
 * ## 为什么挂在这个事件位上
 *
 * 用的是既有的 `addProjectRootsListener`（工作区根注册/切换），**不新造一条项目生命周期**。
 * 「项目被打开」在本产品里就等于「它成了某个会话的工作区根」，再造一个 open 事件只会多出
 * 一个要和它对齐的真相源。
 *
 * ## 三条节流，缺一个都会变成开机扫盘
 *
 * - **每个根一次**：进程内记住扫过的根。根事件在切换 active root、fork 会话时都会触发，
 *   不去重的话同一个仓会被反复扫；
 * - **延后到空闲**：打开项目的那一刻用户正等着界面，不该和一次全量目录扫描抢 I/O；
 * - **best-effort**：同步失败只记日志。索引是加速器，建不起来时产品必须照常可用
 *   （`knowledge:search` 零命中时还会自己再补一次）。
 */
interface KnowledgeProjectSyncOptions {
  /** 打开项目后延后多久开扫；默认 3 秒，让界面先画完。 */
  readonly delayMs?: number
}

const DefaultSyncDelayMs = 3_000

export function wireKnowledgeProjectSync(
  workspaceRootService: WorkspaceRootService,
  knowledgeService: KnowledgeService,
  options: KnowledgeProjectSyncOptions = {}
): () => void {
  const delayMs = Math.max(0, Math.round(options.delayMs ?? DefaultSyncDelayMs))
  const syncedRoots = new Set<string>()
  const timers = new TimerScope({ name: 'KnowledgeProjectSync' })

  const scheduleSync = (workspaceRoot: string): void => {
    if (syncedRoots.has(workspaceRoot)) return
    // 先记账再排期：同一轮事件里同一个根可能来自多个会话，晚一步去重等于扫两遍。
    syncedRoots.add(workspaceRoot)

    timers.after(delayMs, () => {
      void knowledgeService
        .syncWorkspace(workspaceRoot)
        .then((result) => {
          log.info('knowledge_project_sync_done', {
            scanned: result.scanned,
            upserted: result.upserted,
            reindexed: result.reindexed,
            removed: result.removed,
          })
        })
        .catch((error) => {
          // 索引建不起来不该影响任何别的事；把根从台账里放回去，下次打开还有机会。
          syncedRoots.delete(workspaceRoot)
          log.warn('knowledge_project_sync_failed', { error: AppError.getMessage(error) })
        })
    })
  }

  const unsubscribe = workspaceRootService.addProjectRootsListener((event) => {
    for (const sessionId of event.sessionIds) {
      for (const root of workspaceRootService.listRoots(sessionId)) {
        if (root.exists) scheduleSync(root.path)
      }
    }
  })

  return () => {
    unsubscribe()
    timers.dispose()
  }
}
