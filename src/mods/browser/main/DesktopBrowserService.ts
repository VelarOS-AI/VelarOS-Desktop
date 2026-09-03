import { basename } from 'node:path'

import { type WorkspaceRootService } from '@mods/project/main/domain'
import {
  assertSameBrowserOrigin,
  type BrowserElementSelection,
  type BrowserPageNavigationResult,
  type BrowserPageWindowState,
  type BrowserRecipeDryRunSummary,
  type BrowserRecipeSkeleton,
  type BrowserRecipeSkeletonPreview,
  type BrowserRecipeSkeletonStep,
  type BrowserRecipeSkeletonStepKind,
  type BrowserSaveRecipeStepRequest,
  type BrowserSaveRecipeStepResult,
  type BrowserScreenshotArtifact,
  type BrowserUserScriptManageRequest,
  type BrowserUserScriptMutationResult,
  type BrowserViewportResult,
  BrowserWorkspaceArtifactDirectoryMap,
  type BrowserWorkspaceArtifactKind,
  type BrowserWorkspaceArtifactListItem,
  BrowserWorkspaceArtifactManager,
  type BrowserWorkspaceArtifactsOverview,
  buildRecipeSkeletonPreview,
  createBrowserSiteWorkspaceFileAccess,
  normalizeBrowserRecipePath,
  type ProjectReadFileResult,
} from '@velaros-ai/browser/core'
import { getRelativePathInsideRoot, toPortableRelativePath } from '@velaros-ai/browser/core'
import type { ElectronBrowserRuntime } from '@velaros-ai/browser/runtime'
import { runBrowserRecipeDryRun } from '@velaros-ai/browser/tools'
import { isPresent, stringifyPretty, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'

import type { DesktopSpaceOverview } from '@velaros/ipc'
import type {
  DesktopBrowserPageLaunchRequest,
  DesktopBrowserPagePresentationRequest,
  DesktopBrowserPageRuntimeRequest,
  DesktopBrowserScreenshotRequest,
  DesktopBrowserSiteRequest,
  DesktopBrowserViewportRequest,
} from '@velaros/ipc'
import type { DesktopBrowserPageNavigationRequest } from '@velaros/ipc'
import { resolveBrowserRuntimeSessionId } from '@velaros/ipc'

import type { DesktopSpaceSessions } from '../../../main/desktop/DesktopSpaceSessions'

import {
  type BrowserViewportWithDeviceMode,
  readBrowserViewportMobile,
} from '../shared/browserViewport'
import { BrowserToolContext } from './context/BrowserTools'
import { BrowserUserScriptService } from './BrowserUserScriptService'

const BrowserArtifactKindByDirectory = Object.fromEntries(
  Object.entries(BrowserWorkspaceArtifactDirectoryMap).map(([kind, directory]) => [
    directory,
    kind as BrowserWorkspaceArtifactKind,
  ])
) as Record<string, BrowserWorkspaceArtifactKind>

const BrowserWorkspacePreviewDefaultMaxChars = 500_000
const BrowserWorkspacePreviewMaxChars = 1_000_000

function clampBrowserWorkspacePreviewMaxChars(maxChars: LooseOptional<number>): number {
  if (!Number.isFinite(maxChars)) return BrowserWorkspacePreviewDefaultMaxChars

  return Math.min(Math.max(Math.trunc(maxChars as number), 1), BrowserWorkspacePreviewMaxChars)
}

/**
 * Browser 空间应用服务。
 *
 * 负责把 renderer 的浏览器页面操作转给 ElectronBrowserRuntime，并把浏览器网站上下文
 * 绑定到 WorkspaceRootService。浏览器 artifact/recipe 读取时会临时进入对应网站 workspace。
 */
class DesktopBrowserService {
  private readonly log = logRuntime.tag('DesktopBrowserService')
  private readonly userScripts: BrowserUserScriptService
  /** 用户直调浏览器能力（干跑 recipe）时复用的工具面装配器；与 Agent 走同一份适配。 */
  private readonly browserToolContext = new BrowserToolContext()

  constructor(
    private readonly desktopSpaceSessions: DesktopSpaceSessions,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly browserRuntime: ElectronBrowserRuntime
  ) {
    this.userScripts = new BrowserUserScriptService(workspaceRootService, browserRuntime)
  }

  /** Renderer 用户脚本管理入口；UI 的显式开关与 Agent 默认禁用语义相互独立。 */
  public manageUserScripts(
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ): Promise<BrowserUserScriptMutationResult> {
    return this.userScripts.manage(sessionId, request, 'user')
  }

  /** 把浏览器页面挂到指定 webContents 上展示。 */
  public attachBrowserPage(
    request: DesktopBrowserPagePresentationRequest
  ): Promise<BrowserPageWindowState> {
    const runtimeSessionId = resolveBrowserRuntimeSessionId(request)
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.presentPage(
      runtimeSessionId,
      browserContext,
      request.webContentsId,
      request.navigationHistory
    )
  }

  /** 启动外部 CDP 浏览器窗口并挂接到当前 session。 */
  public launchExternalBrowserPage(
    request: DesktopBrowserPageLaunchRequest
  ): Promise<BrowserPageWindowState> {
    const runtimeSessionId = resolveBrowserRuntimeSessionId(request)
    const browserContext = this.getBrowserContext(request.sessionId)
    const launchOptions: Omit<DesktopBrowserPageLaunchRequest, 'sessionId' | 'browserScopeId'> = {}
    if (request.url) launchOptions.url = request.url
    if (request.executablePath) launchOptions.executablePath = request.executablePath
    if (request.userDataDir) launchOptions.userDataDir = request.userDataDir
    if (request.profileDirectory) launchOptions.profileDirectory = request.profileDirectory
    if (isPresent(request.useRealKeychain)) launchOptions.useRealKeychain = request.useRealKeychain
    if (request.args) launchOptions.args = request.args
    if (isPresent(request.timeoutMs)) launchOptions.timeoutMs = request.timeoutMs

    return this.browserRuntime.launchExternalBrowserPage(
      runtimeSessionId,
      browserContext,
      launchOptions
    )
  }

  /** 隐藏当前 session 的浏览器页面，但不清除网站上下文。 */
  public detachBrowserPage(
    request: DesktopBrowserPageRuntimeRequest
  ): Promise<BrowserPageWindowState> {
    const runtimeSessionId = resolveBrowserRuntimeSessionId(request)
    return this.browserRuntime.hideSession(runtimeSessionId)
  }

  /** 执行浏览器导航动作，例如打开 URL、前进后退或刷新。 */
  public navigateBrowserPage(
    request: DesktopBrowserPageNavigationRequest
  ): Promise<BrowserPageNavigationResult> {
    const runtimeSessionId = resolveBrowserRuntimeSessionId(request)
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.navigatePage(runtimeSessionId, browserContext, {
      action: request.action,
      url: request.url,
    })
  }

  /** 切换当前受控页面的真实 CSS viewport。 */
  public setBrowserViewport(
    request: DesktopBrowserViewportRequest
  ): Promise<BrowserViewportResult> {
    const runtimeSessionId = resolveBrowserRuntimeSessionId(request)
    const browserContext = this.getBrowserContext(request.sessionId)
    const mobile = readBrowserViewportMobile(request)
    const viewport: BrowserViewportWithDeviceMode = {
      width: request.width,
      height: request.height,
      ...(mobile === undefined ? {} : { mobile }),
    }
    return this.browserRuntime.setViewport(runtimeSessionId, browserContext, viewport)
  }

  /** 进入一个浏览器网站工作区，并返回最新系统 overview。 */
  public enterBrowserSite(request: DesktopBrowserSiteRequest): DesktopSpaceOverview {
    const url = request.url?.trim()
    if (!url) {
      throw new AppError('VALIDATION', '浏览器网站 URL 不能为空。')
    }

    this.workspaceRootService.enterBrowserSiteContext(request.sessionId, url)
    return this.desktopSpaceSessions.getOverview(request.sessionId)
  }

  /** 截取当前浏览器页面，并把截图作为 artifact 保存。 */
  public async captureBrowserPageScreenshot(
    request: DesktopBrowserScreenshotRequest
  ): Promise<BrowserScreenshotArtifact> {
    const runtimeSessionId = resolveBrowserRuntimeSessionId(request)
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.captureScreenshot(runtimeSessionId, browserContext, request)
  }

  /** 离开浏览器网站：关闭浏览器 session 并清理 workspace site context。 */
  public async leaveBrowserSite(sessionId: string): Promise<DesktopSpaceOverview> {
    await this.browserRuntime.closeSession(sessionId)
    this.workspaceRootService.clearBrowserSiteContext(sessionId)
    return this.desktopSpaceSessions.getOverview(sessionId)
  }

  /** 列出浏览器网站 workspace 中的 artifacts。 */
  public async getBrowserWorkspaceArtifacts(
    sessionId: string,
    kind?: BrowserWorkspaceArtifactKind,
    limit = 80
  ): Promise<BrowserWorkspaceArtifactsOverview> {
    const browserContext = this.getBrowserContext(sessionId)
    const safeLimit = Math.min(Math.max(Math.trunc(limit || 80), 1), 300)
    const manager = new BrowserWorkspaceArtifactManager(
      createBrowserSiteWorkspaceFileAccess(browserContext)
    )
    const manifest = await manager.getManifest(browserContext)
    const entries = await manager.listArtifacts({
      context: browserContext,
      kind,
      limit: safeLimit,
    })
    const artifacts = entries
      .map((entry): Nullable<BrowserWorkspaceArtifactListItem> => {
        const rawRelativePath = getRelativePathInsideRoot(browserContext.workspaceRoot, entry.path)
        if (!rawRelativePath) return null
        const relativePath = toPortableRelativePath(rawRelativePath)
        const directory = relativePath.split('/')[0] ?? ''
        const artifactKind = BrowserArtifactKindByDirectory[directory]
        if (!artifactKind) return null

        return {
          kind: artifactKind,
          type: entry.type,
          path: entry.path,
          relativePath,
          name: basename(entry.path),
        }
      })
      .filter((entry): entry is BrowserWorkspaceArtifactListItem => !!entry)

    return {
      browserContext,
      manifest,
      artifacts,
    }
  }

  /**
   * 有界读取当前站点工作区文件，供浏览器布局里的聊天文件链接预览。
   *
   * browser:files 的写入结果使用绝对路径；持久化卡片也可能保留相对路径。这里同时接受
   * 两种形态，但绝对路径必须仍位于当前激活站点的私有 workspace 内，绝不回退到系统文件读取。
   */
  public async readBrowserWorkspaceFile(
    sessionId: string,
    path: string,
    maxChars?: number
  ): Promise<ProjectReadFileResult> {
    const browserContext = this.getBrowserContext(sessionId)
    const normalizedPath = path.trim()
    if (!normalizedPath) {
      throw new AppError('VALIDATION', '浏览器工作区文件路径不能为空。')
    }

    return createBrowserSiteWorkspaceFileAccess(browserContext).readWorkspacePath(
      normalizedPath,
      1,
      undefined,
      clampBrowserWorkspacePreviewMaxChars(maxChars)
    )
  }

  /**
   * 读取 recipe skeleton 预览。
   *
   * 路径只能位于当前网站 workspace 的 recipes/ 下，且 recipe URL 必须与当前浏览器 origin 一致。
   */
  public async getBrowserRecipeSkeletonPreview(
    sessionId: string,
    path: string
  ): Promise<BrowserRecipeSkeletonPreview> {
    const browserContext = this.getBrowserContext(sessionId)
    const recipePath = normalizeBrowserRecipePath(path)
    const access = createBrowserSiteWorkspaceFileAccess(browserContext)
    const file = await access.readFile(recipePath, 1, undefined, 500000)
    const preview = buildRecipeSkeletonPreview(recipePath, file.content)
    assertSameBrowserOrigin(preview.url, browserContext.url)
    return preview
  }

  /**
   * 干跑一份 recipe skeleton（制品面板「干跑」按钮的落点）。
   *
   * 走 `@velaros-ai/browser` 的 recipe 执行器本体，与模型调 `browser:recipe
   * action=run_skeleton dryRun=true` 是同一段代码：按钮不再往输入框塞一句点名工具的中文。
   * 没有审批通道（这是一次用户主动点击，不是模型动作），因此浏览器动作策略若判 `confirm`
   * 会直接拒绝——预检只做 inspect/query，正常策略下不触发。
   */
  public async dryRunRecipe(sessionId: string, path: string): Promise<BrowserRecipeDryRunSummary> {
    const browserContext = this.getBrowserContext(sessionId)
    const recipePath = normalizeBrowserRecipePath(path)
    const abortController = new AbortController()
    const browser = this.browserToolContext.buildBrowser({
      abortSignal: abortController.signal,
      browserRuntime: this.browserRuntime,
      browserSessionId: sessionId,
      projectSessionId: sessionId,
      getBrowserContext: () => browserContext,
      isBrowserModeActive: () => true,
      workspaceRootService: this.workspaceRootService,
    })

    return runBrowserRecipeDryRun(
      { path: recipePath },
      { abortSignal: abortController.signal, browser }
    )
  }

  /** 将元素选择器结果追加为 recipe step，写入 recipes/picker-steps.json（或指定路径）。 */
  public async saveRecipeStepFromSelection(
    request: BrowserSaveRecipeStepRequest
  ): Promise<BrowserSaveRecipeStepResult> {
    const browserContext = this.getBrowserContext(request.sessionId)
    const recipePath = normalizeBrowserRecipePath(request.recipePath ?? 'recipes/picker-steps.json')
    const access = createBrowserSiteWorkspaceFileAccess(browserContext)
    const manager = new BrowserWorkspaceArtifactManager(access)

    const stepKind = request.stepKind ?? inferRecipeStepKindFromSelection(request.selection)
    const step = buildRecipeStepFromSelection({
      selection: request.selection,
      stepKind,
    })

    let skeleton: BrowserRecipeSkeleton
    try {
      const existing = await access.readFile(recipePath, 1, undefined, 500000)
      skeleton = JSON.parse(existing.content) as BrowserRecipeSkeleton
      skeleton.suggestedSteps = [...(skeleton.suggestedSteps ?? []), step]
    } catch (error) {
      this.log.debug('读取现有浏览器 recipe skeleton 失败，创建新的 picker steps recipe', {
        recipePath,
        error: AppError.from(error).message,
      })
      skeleton = {
        version: 1,
        url: browserContext.url,
        title: request.selection.title || 'Picker steps',
        summary: 'Steps captured from element picker.',
        generatedAt: Date.now(),
        sourceSnapshotPath: null,
        sectionHeadings: [],
        primaryLinks: [],
        inputs: [],
        suggestedSteps: [step],
      }
    }

    await manager.writeArtifact({
      context: browserContext,
      kind: 'recipe',
      format: 'json',
      content: `${stringifyPretty(skeleton)}\n`,
      name: recipePath.replace(/^recipes\//, '').replace(/\.json$/, ''),
      overwrite: true,
    })

    return {
      recipePath,
      stepId: step.id,
      stepCount: skeleton.suggestedSteps.length,
    }
  }

  /** 获取当前 session 的浏览器网站上下文；没有上下文时所有浏览器 workspace 操作都应失败。 */
  private getBrowserContext(sessionId: string) {
    const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    return browserContext
  }
}

function buildRecipeStepFromSelection(input: {
  selection: BrowserElementSelection
  stepKind: BrowserRecipeSkeletonStepKind
}): BrowserRecipeSkeletonStep {
  const target = {
    css: input.selection.target?.css ?? input.selection.selector,
    role: input.selection.target?.role ?? input.selection.role,
    text: input.selection.target?.text ?? input.selection.text,
    name: toNullable(input.selection.target?.name ?? input.selection.attributes?.name),
    attributes: input.selection.target?.attributes ?? input.selection.attributes,
  }

  return {
    id: `step_${input.stepKind}_${Date.now()}`,
    kind: input.stepKind,
    title: input.selection.label || input.selection.text || input.stepKind,
    instruction:
      input.stepKind === 'fill_field'
        ? `填写 ${input.selection.label || input.selection.text || '字段'}。`
        : `点击 ${input.selection.label || input.selection.text || '目标元素'}。`,
    target,
    text: input.selection.text || undefined,
  }
}

function inferRecipeStepKindFromSelection(
  selection: BrowserElementSelection
): BrowserRecipeSkeletonStepKind {
  const tagName = selection.tagName.toLowerCase()
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') return 'fill_field'

  if (tagName === 'a') return 'follow_link'

  return 'click_action'
}

export { DesktopBrowserService }
