import { AppError } from '@velaros/core/error'
import { ChatRuntimeEvents } from '@velaros/core/types'

import { createBrowserWorkspaceFileAccess } from '../../BrowserWorkspaceFileAccess'
import type { ExecutionEventBus } from '../../execution/Events'
import type {
  ToolBrowserApi,
  ToolBrowserRuntimeApi,
  ToolCodingSessionApi,
} from '../../tools/ToolTypes'
import type { WorkspaceRootService } from '../../workspace/domain'

import { enterBrowserToolMode, leaveBrowserToolMode } from './ToolCategoryModeSync'

interface BuildBrowserToolContextArgs {
  abortSignal: AbortSignal
  browserRuntime?: ToolBrowserRuntimeApi
  browserSessionId: string
  projectSessionId: string
  codingSession?: ToolCodingSessionApi
  events?: ExecutionEventBus
  getBrowserContext: ToolBrowserApi['getContext']
  isBrowserModeActive: ToolBrowserApi['isActive']
  workspaceRootService: WorkspaceRootService
}

/**
 * 浏览器工具上下文：把浏览器运行时接口适配成给工具用的浏览器接口。
 *
 * 工具调用层只关心站点上下文和各种语义化操作，
 * 实际底层由浏览器运行时接口处理会话、截图和页面交互。
 *
 * 设计要点：
 *  - 所有需要打开浏览器的方法都经过 runWithActiveBrowserRuntime 校验：
 *    必须存在浏览器运行时且已进入站点，否则抛浏览器未激活错误，避免空指针。
 *  - 浏览器制品文件直接限制在浏览器站点工作区根下，不走工作区编辑内核。
 *  - 离开站点会先关闭会话再清理工作区上下文，顺序不能反，否则会出现会话已关但上下文仍引用的问题。
 */
class BrowserToolContext {
  public buildBrowser(args: BuildBrowserToolContextArgs): ToolBrowserApi {
    return {
      isActive: args.isBrowserModeActive,
      getContext: args.getBrowserContext,
      enterSite: async (url) => {
        const context = args.workspaceRootService.enterBrowserSiteContext(
          args.browserSessionId,
          url
        )
        if (args.codingSession) {
          enterBrowserToolMode(args.codingSession, '已进入浏览器网站工作区，自动切换浏览器工具模式')
        }
        return context
      },
      leaveSite: async () => {
        if (args.isBrowserModeActive()) {
          await args.browserRuntime!.closeSession(args.browserSessionId)
        }
        args.workspaceRootService.clearBrowserSiteContext(args.browserSessionId)
        if (args.codingSession) {
          leaveBrowserToolMode(args.codingSession, {
            hasProjectWorkspace: args.workspaceRootService.hasActiveProjectRoot(
              args.projectSessionId
            ),
            reason: '已退出浏览器网站工作区，自动恢复项目工具模式',
          })
        }
      },
      showPage: () =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.showPage(args.browserSessionId, browserContext, args.abortSignal)
        ),
      hidePage: () =>
        this.runWithActiveBrowserRuntime(args, async () =>
          args.browserRuntime!.hideSession(args.browserSessionId)
        ),
      inspectPage: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.inspectPage(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      captureScreenshot: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.captureScreenshot(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      performTargetAction: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.performTargetAction(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      navigatePage: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.navigatePage(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      scrollPage: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.scrollPage(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      queryElements: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.queryElements(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      getPageDiagnostics: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.getPageDiagnostics(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      typeText: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.typeText(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      pressKey: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.pressKey(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      moveMouse: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.moveMouse(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      clickCoordinates: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.clickCoordinates(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      waitForSelector: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.waitForSelector(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      setViewport: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.setViewport(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      setPageZoom: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.setPageZoom(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      listPendingEvents: () =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.listPendingEvents(
            args.browserSessionId,
            browserContext,
            args.abortSignal
          )
        ),
      handleDialog: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.handleDialog(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      handleDownload: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.handleDownload(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      handlePermission: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.handlePermission(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      uploadFile: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.uploadFile(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      fetchResource: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.fetchResource(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      listMediaSources: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.listMediaSources(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      listPageResources: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.listPageResources(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      exportPagePdf: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.exportPagePdf(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      readPageStorage: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.readPageStorage(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      evaluateScript: (options) =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.evaluateScript(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      getPageState: () =>
        this.runWithActiveBrowserRuntime(args, (browserContext) =>
          args.browserRuntime!.getPageState(args.browserSessionId, browserContext, args.abortSignal)
        ),
      consumeUserActivitySummary: () =>
        args.browserRuntime?.consumeUserActivitySummary?.(args.browserSessionId) ?? null,
      listFiles: (options) => this.getBrowserFileAccess(args).listFiles(options),
      readFile: (path, startLine, endLine, maxChars) =>
        this.getBrowserFileAccess(args).readFile(path, startLine, endLine, maxChars),
      writeFile: (path, content, options) =>
        this.getBrowserFileAccess(args).writeFile(path, content, options),
    }
  }

  private getBrowserFileAccess(args: BuildBrowserToolContextArgs) {
    const browserContext = args.workspaceRootService.getBrowserSiteContext(args.browserSessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    // 浏览器站点私有工区：读写限制在站点 workspaceRoot 内，不走项目内核。
    return createBrowserWorkspaceFileAccess(browserContext.workspaceRoot)
  }

  /**
   * 页面类操作的前置守卫：要求已有 `site context`，并确保底层 `page` 已 `open`。
   * 文件类 API（`list`/`read`/`write`）走 `getBrowserFileAccess`，不强制 `openPage`。
   */
  private async runWithActiveBrowserRuntime<T>(
    args: BuildBrowserToolContextArgs,
    action: (browserContext: NonNullable<ReturnType<ToolBrowserApi['getContext']>>) => Promise<T>
  ): Promise<T> {
    const browserContext = args.getBrowserContext()
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    await args.browserRuntime!.waitForUserActivityIdle?.(
      args.browserSessionId,
      args.abortSignal,
      (_sessionId, state) => {
        if (state === 'waiting') {
          args.events?.emitRuntime(ChatRuntimeEvents.phase('waiting-user-browser'))
          return
        }

        args.events?.emitRuntime(ChatRuntimeEvents.phase('executing-tool'))
      }
    )

    const runAction = async () => {
      await args.browserRuntime!.openPage(args.browserSessionId, browserContext, args.abortSignal)
      return action(browserContext)
    }

    if (args.browserRuntime!.withModelAction)
      return args.browserRuntime!.withModelAction(args.browserSessionId, runAction)

    return runAction()
  }
}

export { BrowserToolContext }
export { BrowserToolContext as AgentBrowserToolContextHelper }
