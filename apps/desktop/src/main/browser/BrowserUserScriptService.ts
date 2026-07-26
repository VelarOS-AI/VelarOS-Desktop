import { dirname, join } from 'node:path'

import type {
  BrowserSiteContext,
  BrowserUserScriptLastRun,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserUserScriptRecord,
} from '@velaros-ai/browser-core'
import { BrowserUserScriptManager, browserUserScriptMatchesUrl } from '@velaros-ai/browser-core'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'

import { createBrowserWorkspaceFileAccess } from '../BrowserWorkspaceFileAccess'
import type { WorkspaceRootService } from '../workspace/domain'

type BrowserUserScriptActor = 'agent' | 'user'
const BrowserUserScriptGlobalDirectoryName = '_user-scripts'
const BrowserUserScriptMutationQueues = new Map<string, Promise<void>>()

async function runSerializedBrowserUserScriptMutation<T>(
  storageRoot: string,
  action: () => Promise<T>
): Promise<T> {
  const previous = BrowserUserScriptMutationQueues.get(storageRoot) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => {
    release = resolve
  })
  const queued = previous.then(() => current)
  BrowserUserScriptMutationQueues.set(storageRoot, queued)
  await previous
  try {
    return await action()
  } finally {
    release()
    if (BrowserUserScriptMutationQueues.get(storageRoot) === queued) {
      BrowserUserScriptMutationQueues.delete(storageRoot)
    }
  }
}

/**
 * 用户脚本属于整个浏览器会话，不属于某个站点目录。
 * 否则在 A 站导入、匹配 B 站的脚本永远不会在 B 站被发现。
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
    const manager = this.createManager(storageContext.workspaceRoot)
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

    return runSerializedBrowserUserScriptMutation(storageRoot, execute)
  }

  /** 页面 ready 后逐个注入；单脚本失败只更新自己的 lastRun，不阻断其他脚本与页面。 */
  public async injectMatchingScripts(sessionId: string, url: string): Promise<void> {
    const context = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!context) return
    const manager = this.createManager(context.workspaceRoot)
    let scripts: Awaited<ReturnType<BrowserUserScriptManager['listRunnable']>>
    try {
      scripts = await runSerializedBrowserUserScriptMutation(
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
        await runSerializedBrowserUserScriptMutation(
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
        await runSerializedBrowserUserScriptMutation(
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

  private createManager(workspaceRoot: string): BrowserUserScriptManager {
    return new BrowserUserScriptManager(
      createBrowserWorkspaceFileAccess(resolveBrowserUserScriptStorageRoot(workspaceRoot))
    )
  }
}

export {
  type BrowserUserScriptActor,
  BrowserUserScriptGlobalDirectoryName,
  BrowserUserScriptService,
  resolveBrowserUserScriptStorageRoot,
}
