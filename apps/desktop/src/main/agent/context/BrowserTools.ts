import { type ExecutionEventBus } from '@velaros-ai/agent'
import { ChatRuntimeEvents } from '@velaros-ai/agent/protocol'
import { createManualApprovalOptions } from '@velaros-ai/agent/tool-contract'
import {
  type BrowserActionPolicyConfig,
  type BrowserActionPolicyRequest,
  BrowserLoginGateLedger,
  checkBrowserActionPolicy,
} from '@velaros-ai/browser/core'
import { type BrowserLoginGatePort, withBrowserLoginGate } from '@velaros-ai/browser/tools'
import { isPresent, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { BrowserUserScriptService } from '../../browser/BrowserUserScriptService'
import { createBrowserSiteWorkspaceFileAccess } from '../../BrowserWorkspaceFileAccess'
import type {
  ToolBrowserApi,
  ToolBrowserRuntimeApi,
  ToolCodingSessionApi,
  ToolExecutionApi,
} from '../../tools/ToolTypes'
import type { WorkspaceRootService } from '../../workspace/domain'
import { synchronizeActiveCapabilityToolMode } from '../CapabilityToolMode'

interface BuildBrowserToolContextArgs {
  abortSignal: AbortSignal
  browserActionPolicy?: BrowserActionPolicyConfig
  browserRuntime?: ToolBrowserRuntimeApi
  browserSessionId: string
  projectSessionId: string
  codingSession?: ToolCodingSessionApi
  events?: ExecutionEventBus
  execution?: ToolExecutionApi
  getBrowserContext: ToolBrowserApi['getContext']
  isBrowserModeActive: ToolBrowserApi['isActive']
  workspaceRootService: WorkspaceRootService
}

function browserUserScriptRequestNeedsManualApproval(
  request: Parameters<ToolBrowserApi['manageUserScripts']>[0]
): Nullable<string> {
  const hasBroadMatch = (patterns: LooseOptional<string[]>): boolean =>
    !!patterns?.some((pattern) => {
      const normalized = pattern.trim().toLowerCase()
      return normalized === '<all_urls>' || normalized.startsWith('*://*')
    })
  switch (request.action) {
    case 'set_enabled':
      return request.enabled ? `启用持久浏览器脚本 ${request.id}` : null
    case 'set_global_enabled':
      return request.enabled ? '启用当前浏览器会话的全部持久浏览器脚本' : null
    case 'run_now':
      return `立即在当前页面运行持久浏览器脚本 ${request.id}`
    case 'delete':
      return `删除持久浏览器脚本 ${request.id}`
    case 'create':
      return request.script.world === 'main' || hasBroadMatch(request.script.match)
        ? `创建高风险持久脚本“${request.script.name}”（main world 或宽泛 URL 范围）`
        : null
    case 'update':
      return request.patch.world === 'main' ||
        hasBroadMatch(request.patch.match) ||
        isPresent(request.patch.match) ||
        isPresent(request.patch.excludeMatch)
        ? `调整持久浏览器脚本 ${request.id} 的 URL 范围或执行权限`
        : null
    case 'list':
    case 'read':
    case 'move':
      return null
  }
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
  /**
   * 登录墙门控账本：**会话级**，不是每轮一份。
   *
   * `buildBrowser` 每轮都会重建工具面，账本跟着新建就会退化成「每轮都问一次」——
   * 用户刚登录完，下一轮又被同一张卡拦住。账本挂在本实例（装配层单例）上按会话分格，
   * 与「登录态全局 partition」这条判决同向：登录是站点级事实，不是回合级事实。
   */
  private readonly loginGateLedgers = new Map<string, BrowserLoginGateLedger>()

  public buildBrowser(args: BuildBrowserToolContextArgs): ToolBrowserApi {
    return withBrowserLoginGate(this.buildBrowserApi(args), this.createLoginGatePort(args), {
      ledger: this.resolveLoginGateLedger(args.browserSessionId),
    })
  }

  private resolveLoginGateLedger(browserSessionId: string): BrowserLoginGateLedger {
    const existing = this.loginGateLedgers.get(browserSessionId)
    if (existing) return existing

    const ledger = new BrowserLoginGateLedger()
    this.loginGateLedgers.set(browserSessionId, ledger)
    return ledger
  }

  /**
   * 登录墙的宿主审批实现。
   *
   * 走 {@link createManualApprovalOptions}：登录必须由用户**亲自**完成，`never-ask` 之类的
   * 权限模式自动放行等于对模型撒谎（页面还停在登录墙上，却告诉它可以继续）。
   * 没有审批通道时按拒绝处理并把原因带回制品，而不是静默放行——静默放行正是本层要补的洞。
   */
  private createLoginGatePort(args: BuildBrowserToolContextArgs): BrowserLoginGatePort {
    return {
      requestLoginCompletion: async ({ message, riskScope }) => {
        const execution = args.execution
        if (!execution)
          return {
            approved: false,
            message: '当前会话没有审批通道，无法请用户完成登录；已按未登录处理。',
          }

        const decision = await execution.awaitConfirmationDecision(
          message,
          args.abortSignal,
          createManualApprovalOptions({ approvalRisk: 'high', riskScope })
        )
        return { approved: decision.approved, message: decision.message }
      },
    }
  }

  private buildBrowserApi(args: BuildBrowserToolContextArgs): ToolBrowserApi {
    return {
      isActive: args.isBrowserModeActive,
      getContext: args.getBrowserContext,
      enterSite: async (url) => {
        const context = args.workspaceRootService.enterBrowserSiteContext(
          args.browserSessionId,
          url
        )
        if (args.codingSession) {
          synchronizeActiveCapabilityToolMode(args.codingSession, {
            hasProjectWorkspace: args.workspaceRootService.hasActiveProjectRoot(
              args.projectSessionId
            ),
            reason: '已进入浏览器站点，按当前能力作用域同步工具模式',
          })
        }
        return context
      },
      leaveSite: async () => {
        if (args.isBrowserModeActive()) {
          await args.browserRuntime!.closeSession(args.browserSessionId)
        }
        args.workspaceRootService.clearBrowserSiteContext(args.browserSessionId)
        if (args.codingSession) {
          synchronizeActiveCapabilityToolMode(args.codingSession, {
            hasProjectWorkspace: args.workspaceRootService.hasActiveProjectRoot(
              args.projectSessionId
            ),
            reason: '已退出浏览器站点，按当前能力作用域同步工具模式',
          })
        }
      },
      showPage: () =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'show' }, (browserContext) =>
          args.browserRuntime!.showPage(args.browserSessionId, browserContext, args.abortSignal)
        ),
      inspectPage: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'inspect' }, (browserContext) =>
          args.browserRuntime!.inspectPage(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      captureScreenshot: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'screenshot', aliases: ['capture_screenshot'] },
          (browserContext) =>
            args.browserRuntime!.captureScreenshot(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      performTargetAction: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          {
            action: options.action,
            aliases: ['target_action', `target_action.${options.action}`],
            label: `target ${options.action}`,
          },
          (browserContext) =>
            args.browserRuntime!.performTargetAction(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      navigatePage: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          {
            action: `navigate.${options.action}`,
            aliases: ['navigate', options.action],
            label: `navigate ${options.action}`,
          },
          (browserContext) =>
            args.browserRuntime!.navigatePage(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      scrollPage: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'scroll' }, (browserContext) =>
          args.browserRuntime!.scrollPage(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      queryElements: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'query' }, (browserContext) =>
          args.browserRuntime!.queryElements(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      getPageDiagnostics: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'diagnostics' },
          (browserContext) =>
            args.browserRuntime!.getPageDiagnostics(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      typeText: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'type' }, (browserContext) =>
          args.browserRuntime!.typeText(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      pressKey: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'key' }, (browserContext) =>
          args.browserRuntime!.pressKey(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      moveMouse: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'mouse.move', aliases: ['mouse'] },
          (browserContext) =>
            args.browserRuntime!.moveMouse(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      clickCoordinates: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'mouse.click', aliases: ['click', 'mouse'] },
          (browserContext) =>
            args.browserRuntime!.clickCoordinates(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      dragTargets: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'mouse.drag', aliases: ['drag', 'mouse'] },
          (browserContext) =>
            args.browserRuntime!.dragTargets(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      waitForSelector: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'wait', aliases: ['wait_for_selector'] },
          (browserContext) =>
            args.browserRuntime!.waitForSelector(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      waitForPage: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'wait', aliases: ['wait_for_page', 'wait_for_url', 'wait_for_function', 'wait_for_text'] },
          (browserContext) =>
            args.browserRuntime!.waitForPage(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      setViewport: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'viewport' }, (browserContext) =>
          args.browserRuntime!.setViewport(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      setPageZoom: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'zoom' }, (browserContext) =>
          args.browserRuntime!.setPageZoom(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      configureNetwork: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'network.configure', aliases: ['network'] },
          (browserContext) =>
            args.browserRuntime!.configureNetwork(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      readNetworkResponseBody: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'network.response_body', aliases: ['network', 'network.read_body'] },
          (browserContext) =>
            args.browserRuntime!.readNetworkResponseBody(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      readNetworkRequestDetails: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'network.request_detail', aliases: ['network', 'network.request'] },
          (browserContext) =>
            args.browserRuntime!.readNetworkRequestDetails(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      configureEmulation: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'emulation.configure', aliases: ['emulation', 'media'] },
          (browserContext) =>
            args.browserRuntime!.configureEmulation(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      startPerformanceTrace: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'performance.trace_start', aliases: ['performance', 'trace'] },
          (browserContext) =>
            args.browserRuntime!.startPerformanceTrace(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      stopPerformanceTrace: () =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'performance.trace_stop', aliases: ['performance', 'trace'] },
          (browserContext) =>
            args.browserRuntime!.stopPerformanceTrace(
              args.browserSessionId,
              browserContext,
              args.abortSignal
            )
        ),
      analyzePerformanceInsight: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'performance.insight', aliases: ['performance'] },
          (browserContext) =>
            args.browserRuntime!.analyzePerformanceInsight(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      captureHeapSnapshot: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'performance.heapsnapshot', aliases: ['performance', 'memory'] },
          (browserContext) =>
            args.browserRuntime!.captureHeapSnapshot(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      startScreencast: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'screencast.start', aliases: ['screencast', 'recording'] },
          (browserContext) =>
            args.browserRuntime!.startScreencast(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      stopScreencast: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'screencast.stop', aliases: ['screencast', 'recording'] },
          (browserContext) =>
            args.browserRuntime!.stopScreencast(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      listPendingEvents: () =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'pending_events' },
          (browserContext) =>
            args.browserRuntime!.listPendingEvents(
              args.browserSessionId,
              browserContext,
              args.abortSignal
            )
        ),
      listPageTargets: () =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'targets', aliases: ['tabs', 'page_targets'] },
          (browserContext) =>
            args.browserRuntime!.listPageTargets(
              args.browserSessionId,
              browserContext,
              args.abortSignal
            )
        ),
      switchPageTarget: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'targets', aliases: ['tabs', 'page_targets'] },
          (browserContext) =>
            args.browserRuntime!.switchPageTarget(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      handleDialog: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'dialog' }, (browserContext) =>
          args.browserRuntime!.handleDialog(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      handleDownload: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'download' }, (browserContext) =>
          args.browserRuntime!.handleDownload(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      handlePermission: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'permission' },
          (browserContext) =>
            args.browserRuntime!.handlePermission(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      uploadFile: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'upload' }, (browserContext) =>
          args.browserRuntime!.uploadFile(
            args.browserSessionId,
            browserContext,
            options,
            args.abortSignal
          )
        ),
      fetchResource: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'fetch_resource', aliases: ['fetch'] },
          (browserContext) =>
            args.browserRuntime!.fetchResource(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      listMediaSources: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'media', aliases: ['list_media'] },
          (browserContext) =>
            args.browserRuntime!.listMediaSources(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      listPageResources: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'resources', aliases: ['list_resources'] },
          (browserContext) =>
            args.browserRuntime!.listPageResources(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      exportPagePdf: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'export_pdf', aliases: ['export'] },
          (browserContext) =>
            args.browserRuntime!.exportPagePdf(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      readPageStorage: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'storage.read', aliases: ['storage'] },
          (browserContext) =>
            args.browserRuntime!.readPageStorage(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      evaluateScript: (options) =>
        this.runPolicyCheckedBrowserRuntimeAction(
          args,
          { action: 'evaluate', aliases: ['script'] },
          (browserContext) =>
            args.browserRuntime!.evaluateScript(
              args.browserSessionId,
              browserContext,
              options,
              args.abortSignal
            )
        ),
      getPageState: () =>
        this.runPolicyCheckedBrowserRuntimeAction(args, { action: 'state' }, (browserContext) =>
          args.browserRuntime!.getPageState(args.browserSessionId, browserContext, args.abortSignal)
        ),
      // 快照只读缓存态，不走 runWithActiveBrowserRuntime：不能触发 openPage/等待用户空闲。
      getTurnContextSnapshot: () =>
        args.isBrowserModeActive()
          ? toNullable(args.browserRuntime?.getTurnContextSnapshot?.(args.browserSessionId))
          : null,
      listFiles: (options) => this.getBrowserFileAccess(args).listFiles(options),
      readFile: (path, startLine, endLine, maxChars) =>
        this.getBrowserFileAccess(args).readFile(path, startLine, endLine, maxChars),
      writeFile: (path, content, options) =>
        this.getBrowserFileAccess(args).writeFile(path, content, options),
      manageUserScripts: (request) => {
        const browserRuntime = args.browserRuntime
        if (!browserRuntime) {
          throw new AppError('VALIDATION', '当前运行环境没有可用的浏览器运行时。')
        }
        const manage = async () => {
          const approvalReason = browserUserScriptRequestNeedsManualApproval(request)
          if (approvalReason) {
            if (!args.execution) {
              throw new AppError('PERMISSION', `${approvalReason}需要用户明确确认。`)
            }
            await args.execution.awaitConfirmation(
              `${approvalReason}。脚本可读取或修改匹配页面；请确认后继续。`,
              args.abortSignal,
              createManualApprovalOptions({
                approvalRisk: 'high',
              })
            )
          }
          return new BrowserUserScriptService(
            args.workspaceRootService,
            browserRuntime
          ).manage(args.browserSessionId, request, 'agent')
        }
        return manage()
      },
    }
  }

  private getBrowserFileAccess(args: BuildBrowserToolContextArgs) {
    const browserContext = args.workspaceRootService.getBrowserSiteContext(args.browserSessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    // 浏览器站点私有工区：读写限制在站点 workspaceRoot 内，不走项目内核。
    return createBrowserSiteWorkspaceFileAccess(browserContext)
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

    const runAction = async () => {
      await args.browserRuntime!.openPage(args.browserSessionId, browserContext, args.abortSignal)
      return action(browserContext)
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

    if (args.browserRuntime!.withModelAction)
      return args.browserRuntime!.withModelAction(args.browserSessionId, runAction)

    return runAction()
  }

  private async runPolicyCheckedBrowserRuntimeAction<T>(
    args: BuildBrowserToolContextArgs,
    request: BrowserActionPolicyRequest,
    action: (browserContext: NonNullable<ReturnType<ToolBrowserApi['getContext']>>) => Promise<T>
  ): Promise<T> {
    await this.enforceBrowserActionPolicy(args, request)
    return this.runWithActiveBrowserRuntime(args, action)
  }

  private async enforceBrowserActionPolicy(
    args: BuildBrowserToolContextArgs,
    request: BrowserActionPolicyRequest
  ): Promise<void> {
    const decision = checkBrowserActionPolicy(args.browserActionPolicy, request)
    switch (decision.kind) {
      case 'allow':
        return
      case 'deny':
        throw new AppError('PERMISSION', decision.reason ?? '浏览器动作被策略拒绝。', undefined, {
          browserAction: decision.action,
          matchedPolicyAction: decision.matchedAction,
        })
    }
  }
}

export { BrowserToolContext }
