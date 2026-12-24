import {
  type BrowserUserScriptManagerApi,
  createBrowserUserScriptStore,
  createBrowserWorkspaceFileAccess,
  type ElectronBrowserRuntimeApi,
} from '@velaros-ai/capabilities/browser'
import type {
  BrowserSiteContext,
  BrowserUserScriptLastRun,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
} from '@velaros-ai/capabilities/browser/contracts'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

/** 谁在改脚本：模型建的一律先停用，改了代码或执行范围也自动停用；界面按用户给的开关。 */
type BrowserUserScriptActor = 'agent' | 'user'

/** 用到的运行时：读页面当前地址、在页面里跑脚本。 */
type BrowserUserScriptRuntime = Pick<
  ElectronBrowserRuntimeApi,
  'getTurnContextSnapshot' | 'getPageState' | 'runUserScript'
>

/**
 * 浏览器用户脚本：界面、模型与页面就绪后的自动注入共用一份脚本仓库与启停语义。
 *
 * 脚本不属于某一个站点，住在全局目录里；匹配规则与索引的串行改写由 Platform 的脚本仓库负责。
 */
interface BrowserUserScriptServiceApi {
  /** 执行一次脚本管理请求；`site` 是这个会话当前进的站点。 */
  manage(
    sessionId: string,
    site: BrowserSiteContext,
    request: BrowserUserScriptManageRequest,
    actor: BrowserUserScriptActor,
    signal: AbortSignal
  ): Promise<BrowserUserScriptMutationResult>
  /** 页面就绪后逐个注入命中的已启用脚本；一个脚本失败只记在它自己的上次运行里，不拦别的脚本与页面。 */
  inject(
    sessionId: string,
    site: BrowserSiteContext,
    url: string,
    signal: AbortSignal
  ): Promise<void>
}

export class BrowserUserScriptService implements BrowserUserScriptServiceApi {
  private readonly log = Log.tag('BrowserUserScripts')
  private readonly store: BrowserUserScriptManagerApi

  public constructor(
    private readonly runtime: BrowserUserScriptRuntime,
    root: string
  ) {
    this.store = createBrowserUserScriptStore(createBrowserWorkspaceFileAccess(root))
  }

  public async manage(
    sessionId: string,
    site: BrowserSiteContext,
    request: BrowserUserScriptManageRequest,
    actor: BrowserUserScriptActor,
    signal: AbortSignal
  ): Promise<BrowserUserScriptMutationResult> {
    signal.throwIfAborted()
    // 命中判定按页面现在的地址算：站点上下文跟着导航更新，页面仍比它新。
    const pageUrl = this.runtime.getTurnContextSnapshot(sessionId)?.url
    const context = pageUrl ? { ...site, url: pageUrl } : site
    switch (request.action) {
      case 'list':
        return { overview: await this.store.getOverview(context) }
      case 'read':
        return this.store.readScript(context, request.id)
      case 'create':
        return this.store.createScript(context, request.script, {
          source:
            actor === 'agent'
              ? 'agent'
              : request.script.source === 'user-import'
                ? 'user-import'
                : 'user',
          // 模型建的代码一律先停用落盘；界面导入要显式给 enabled=true 才启用。
          enabled: actor === 'user' && !!request.script.enabled,
        })
      case 'update':
        return this.store.updateScript(context, request.id, request.patch, {
          disableAfterExecutionChange: actor === 'agent',
        })
      case 'set_enabled':
        return this.store.setScriptEnabled(context, request.id, request.enabled)
      case 'set_global_enabled':
        return this.store.setGlobalEnabled(context, request.enabled)
      case 'move':
        return this.store.moveScript(context, request.id, request.direction)
      case 'delete':
        return this.store.deleteScript(context, request.id)
      case 'run_now': {
        const current = await this.store.readScript(context, request.id)
        signal.throwIfAborted()
        const { url } = await this.runtime.getPageState(sessionId, context, signal)
        signal.throwIfAborted()
        if (!this.store.matchesUrl(current.script, url))
          throw userFacingError('VALIDATION', `当前页面地址 ${url} 不符合这个脚本的匹配规则。`, {
            key: 'errors.browserWorkspace.userScriptUrlMismatch',
            params: { url },
          })
        const page = { ...context, url }
        const run = await this.runtime.runUserScript(
          sessionId,
          page,
          {
            script: current.script,
            code: current.code,
            force: true,
          },
          signal
        )
        signal.throwIfAborted()
        await this.store.recordRun(current.script.id, run)
        return { overview: await this.store.getOverview(page), script: current.script, run }
      }
    }
  }

  public async inject(
    sessionId: string,
    site: BrowserSiteContext,
    url: string,
    signal: AbortSignal
  ): Promise<void> {
    let scripts: Awaited<ReturnType<BrowserUserScriptManagerApi['listRunnable']>>
    try {
      scripts = await this.store.listRunnable(url)
    } catch (error) {
      this.log.warn('读取浏览器用户脚本失败', { sessionId, url, error: AppError.getMessage(error) })
      return
    }
    const page = { ...site, url }
    for (const candidate of scripts) {
      if (signal.aborted) return
      let run: BrowserUserScriptLastRun
      try {
        run = await this.runtime.runUserScript(sessionId, page, candidate, signal)
      } catch (error) {
        if (signal.aborted) return
        const now = Date.now()
        run = {
          status: 'error',
          url,
          documentId: `host-error-${now}`,
          scriptRevision: candidate.script.revision,
          startedAt: now,
          finishedAt: now,
          error: AppError.getMessage(error),
        }
      }
      if (signal.aborted) return
      if (run.status !== 'success')
        this.log.warn('浏览器用户脚本没有注入成功', {
          sessionId,
          url,
          scriptId: candidate.script.id,
          status: run.status,
          error: run.error,
        })
      // 上次运行只是给界面看的记录：写不进去不影响页面，也不影响下一个脚本。
      await this.store.recordRun(candidate.script.id, run).catch((error: unknown) =>
        this.log.warn('记录浏览器用户脚本运行结果失败', {
          scriptId: candidate.script.id,
          error: AppError.getMessage(error),
        })
      )
    }
  }
}
