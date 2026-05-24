import { AppError } from '@shared/error'

import type { ToolBrowserApi, ToolBrowserRuntimeApi } from '../../tools/ToolTypes'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../workspace/domain'

interface BuildBrowserToolContextArgs {
  abortSignal: AbortSignal
  browserRuntime?: ToolBrowserRuntimeApi
  browserSessionId: string
  getBrowserContext: ToolBrowserApi['getContext']
  isBrowserModeActive: ToolBrowserApi['isActive']
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
}

/**
 * BrowserToolContext — 把 ToolBrowserRuntimeApi 适配成给工具用的 ToolBrowserApi。
 *
 * 工具调用层只关心 BrowserSiteContext + 各种语义化操作（enterSite / inspectPage / clickElement…），
 * 实际底层由 ToolBrowserRuntimeApi 处理 session、screenshot、DOM 交互。
 *
 * 设计要点：
 *  - 所有需要打开浏览器的方法都经过 `runWithActiveBrowserRuntime` 校验：
 *    必须存在 browserRuntime 且已 enterSite，否则抛 BROWSER_NOT_ACTIVE，避免空指针。
 *  - 浏览器内的“workspace 操作”（listFiles / readFile / runVerification 等）会重定向到
 *    BrowserSiteContext.workspaceRoot 下的隔离工作区，不影响主 IDE 工作区。
 *  - leaveSite 会先关 session 再清 workspace context，顺序不能反，否则会出现 session 已关但 context 仍引用的问题。
 */
class BrowserToolContext {
  public buildBrowser(args: BuildBrowserToolContextArgs): ToolBrowserApi {
    return {
      isActive: args.isBrowserModeActive,
      getContext: args.getBrowserContext,
      enterSite: async (url) => args.workspaceRootService.enterBrowserSiteContext(args.browserSessionId, url),
      leaveSite: async () => {
        await args.browserRuntime?.closeSession(args.browserSessionId)
        args.workspaceRootService.clearBrowserSiteContext(args.browserSessionId)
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
      listFiles: (options) =>
        this.runInActiveBrowserWorkspace(args, () =>
          args.workspaceDomainService.listFiles(options)
        ),
      readFile: (path, startLine, endLine, maxChars) =>
        this.runInActiveBrowserWorkspace(args, () =>
          args.workspaceDomainService.readFile(
            path,
            startLine,
            endLine,
            maxChars,
            args.browserSessionId
          )
        ),
      writeFile: (path, content, options) =>
        this.runInActiveBrowserWorkspace(args, () =>
          args.workspaceDomainService.writeFile(path, content, options, args.browserSessionId)
        ),
    }
  }

  private async runInActiveBrowserWorkspace<T>(
    args: BuildBrowserToolContextArgs,
    action: () => Promise<T>
  ): Promise<T> {
    const browserContext = args.workspaceRootService.getBrowserSiteContext(args.browserSessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    return args.workspaceRootService.runWithBrowserWorkspace(
      args.browserSessionId,
      browserContext.url,
      async () => action()
    )
  }

  private async runWithActiveBrowserRuntime<T>(
    args: BuildBrowserToolContextArgs,
    action: (browserContext: NonNullable<ReturnType<ToolBrowserApi['getContext']>>) => Promise<T>
  ): Promise<T> {
    const browserContext = args.getBrowserContext()
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    if (!args.browserRuntime) {
      throw new AppError('VALIDATION', '当前运行时没有可用的浏览器页面会话能力。')
    }

    await args.browserRuntime.openPage(args.browserSessionId, browserContext, args.abortSignal)
    return action(browserContext)
  }
}

export { BrowserToolContext }
export { BrowserToolContext as AgentBrowserToolContextHelper }
