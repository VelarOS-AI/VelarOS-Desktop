import { dirname, join } from 'node:path'

import type {
  BrowserSiteContext,
  BrowserUserScriptLastRun,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserUserScriptRecord,
} from '@velaros-ai/browser/core'
import { BrowserUserScriptManager, browserUserScriptMatchesUrl } from '@velaros-ai/browser/core'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'

import { createBrowserWorkspaceFileAccess } from '../BrowserWorkspaceFileAccess'
import { KeyedSerialQueue } from '../storage/core/SerialQueue'
import type { WorkspaceRootService } from '../workspace/domain'

type BrowserUserScriptActor = 'agent' | 'user'
const BrowserUserScriptGlobalDirectoryName = '_user-scripts'
/** 用户脚本按存储根串行改写（读整包 → 改一条 → 整包落盘，交叉即丢改动）。 */
const browserUserScriptMutations = new KeyedSerialQueue()

/**
 * 用户脚本住在**站点工作区的容器目录**里，不属于某个站点子目录。
 * 否则在 A 站导入、匹配 B 站的脚本永远不会在 B 站被发现。
 *
 * 站点工作区按站点分格（`<root>/browser-sites/<site>`）之后，这一格自然升格成
 * `<root>/browser-sites/_user-scripts`——跨会话共享，与登录态全局 partition 同轴：
 * 用户昨天导入的脚本，今天新开会话仍然在。历史位置（`<session>/browser/_user-scripts`）
 * 由调用方作为只读回退根一起挂上。
 */
function resolveBrowserUserScriptStorageRoot(siteWorkspaceRoot: string): string {
  return join(dirname(siteWorkspaceRoot), BrowserUserScriptGlobalDirectoryName)
}

interface BrowserUserScriptRuntime {
  getTurnContextSnapshot?: (sessionId: string) => Nullable<{ url: Nullable<string> }>
  getPageState: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<{ url: string }>
  runUserScript: (
    sessionId: string,
    context: BrowserSiteContext,
    input: { script: BrowserUserScriptRecord; code: string; force?: boolean },
    abortSignal?: AbortSignal
  ) => Promise<BrowserUserScriptLastRun>
}

/**
 * 用户脚本应用服务：统一 Agent、Renderer IPC 与导航自动注入的持久化语义。
 * 文件统一落在浏览器会话的全局用户脚本目录，由各站点共享匹配和启停状态。
 */
class BrowserUserScriptService {
  private readonly log = logRuntime.tag('BrowserUserScriptService')

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly browserRuntime: BrowserUserScriptRuntime
  ) {}

  public async manage(
    sessionId: string,
    request: BrowserUserScriptManageRequest,
    actor: BrowserUserScriptActor
  ): Promise<BrowserUserScriptMutationResult> {
    const storageContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!storageContext) throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    const snapshotUrl = this.browserRuntime.getTurnContextSnapshot?.(sessionId)?.url
    let context = snapshotUrl ? { ...storageContext, url: snapshotUrl } : storageContext
    const manager = this.createManager(storageContext)
    const storageRoot = resolveBrowserUserScriptStorageRoot(storageContext.workspaceRoot)

    const execute = async (): Promise<BrowserUserScriptMutationResult> => {
      switch (request.action) {
        case 'list':
          return { overview: await manager.getOverview(context) }
        case 'read':
          return manager.readScript(context, request.id)
        case 'create':
          return manager.createScript(context, request.script, {
            source:
              actor === 'agent'
                ? 'agent'
                : request.script.source === 'user-import'
                  ? 'user-import'
                  : 'user',
            // Agent 创建的持久执行代码永远先以 disabled 落盘；UI 导入必须显式传 enabled=true。
            enabled: actor === 'user' && !!request.script.enabled,
          })
        case 'update':
          return manager.updateScript(context, request.id, request.patch, {
            disableAfterExecutionChange: actor === 'agent',
          })
        case 'set_enabled':
          return manager.setScriptEnabled(context, request.id, request.enabled)
        case 'set_global_enabled':
          return manager.setGlobalEnabled(context, request.enabled)
        case 'move':
          return manager.moveScript(context, request.id, request.direction)
        case 'delete':
          return manager.deleteScript(context, request.id)
        case 'run_now': {
          const current = await manager.readScript(context, request.id)
          const pageState = await this.browserRuntime.getPageState(sessionId, context)
          const currentUrl = pageState.url
          context = { ...context, url: currentUrl }
          if (!browserUserScriptMatchesUrl(current.script, currentUrl)) {
            throw new AppError('VALIDATION', '当前页面 URL 不符合该脚本的匹配规则。', undefined, {
              url: currentUrl,
              scriptId: current.script.id,
            })
          }
          const run = await this.browserRuntime.runUserScript(sessionId, context, {
            script: current.script,
            code: current.code,
            force: true,
          })
          await manager.recordRun(current.script.id, run)
          return {
            overview: await manager.getOverview(context),
            script: current.script,
            run,
          }
        }
      }
    }

    return browserUserScriptMutations.run(storageRoot, execute)
  }

  /** 页面 ready 后逐个注入；单脚本失败只更新自己的 lastRun，不阻断其他脚本与页面。 */
  public async injectMatchingScripts(sessionId: string, url: string): Promise<void> {
    const context = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!context) return
    const manager = this.createManager(context)
    let scripts: Awaited<ReturnType<BrowserUserScriptManager['listRunnable']>>
    try {
      scripts = await browserUserScriptMutations.run(
        resolveBrowserUserScriptStorageRoot(context.workspaceRoot),
        () => manager.listRunnable(url)
      )
    } catch (error) {
      this.log.warn('读取浏览器用户脚本失败', {
        sessionId,
        url,
        error: AppError.from(error).message,
      })
      return
    }

    for (const candidate of scripts) {
      try {
        const run = await this.browserRuntime.runUserScript(sessionId, context, candidate)
        await browserUserScriptMutations.run(
          resolveBrowserUserScriptStorageRoot(context.workspaceRoot),
          () => manager.recordRun(candidate.script.id, run)
        )
        if (run.status !== 'success') {
          this.log.warn('浏览器用户脚本未成功注入', {
            sessionId,
            url,
            scriptId: candidate.script.id,
            status: run.status,
            error: run.error,
          })
        }
      } catch (error) {
        const now = Date.now()
        const failure = {
          status: 'error' as const,
          url,
          documentId: `host-error-${now}`,
          scriptRevision: candidate.script.revision,
          startedAt: now,
          finishedAt: Date.now(),
          error: AppError.from(error).message,
        }
        await browserUserScriptMutations.run(
          resolveBrowserUserScriptStorageRoot(context.workspaceRoot),
          () => manager.recordRun(candidate.script.id, failure)
        ).catch(
          () =>
            undefined /* arch-guard:silent-catch-ok 记录运行结果是尽力而为的遥测，脚本真实错误已在 failure 中 */
        )
        this.log.warn('浏览器用户脚本注入异常已隔离', {
          sessionId,
          url,
          scriptId: candidate.script.id,
          error: failure.error,
        })
      }
    }
  }

  private createManager(context: BrowserSiteContext): BrowserUserScriptManager {
    return new BrowserUserScriptManager(
      createBrowserWorkspaceFileAccess(
        resolveBrowserUserScriptStorageRoot(context.workspaceRoot),
        (context.legacyWorkspaceRoots ?? []).map(resolveBrowserUserScriptStorageRoot)
      )
    )
  }
}

export {
  type BrowserUserScriptActor,
  BrowserUserScriptGlobalDirectoryName,
  BrowserUserScriptService,
  resolveBrowserUserScriptStorageRoot,
}
