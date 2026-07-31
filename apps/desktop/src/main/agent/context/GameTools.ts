import { createHash } from 'node:crypto'
import { join } from 'node:path'

import {
  type BrowserActionPolicyConfig,
  type BrowserActionPolicyRequest,
  type BrowserSiteContext,
  checkBrowserActionPolicy,
} from '@velaros-ai/browser/core'
import { isNotNull, isPresent, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import {
  createGameCapability,
  createGameManifestEditor,
  createGameProjectCapabilityFromText,
  type GameApprovedProcessHost,
  type GameCapability,
  type GameManagedDevProcess,
  type GameRuntimeObserver,
  type GameRuntimePageHost,
  type GameTurnContextCoordinator,
} from '@velaros-ai/game/composition'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
} from '@velaros-ai/workspace'

import type { GameRuntimeStatus } from '@velaros/ipc'

import {
  hasDesktopGameProjectManifest,
  loadDesktopGameProjectSource,
  prepareDesktopGameArtifactRoot,
  readDesktopGameLogTail,
} from '../../storage/game/GameProjectStore'
import type { ToolBrowserRuntimeApi, ToolContext } from '../../tools/ToolTypes'

type ToolGameApi = GameCapability['toolApi']

const MaxStartupLogChars = 64 * 1024
const SensitiveUrlKeyPattern = /(?:auth|credential|key|password|secret|token)/iu

function revisionFor(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function stripAnsiControlSequences(input: string): string {
  let output = ''
  for (let index = 0; index < input.length; index += 1) {
    if (input.charCodeAt(index) === 27 && input[index + 1] === '[') {
      index += 2
      while (
        index < input.length &&
        (input.charCodeAt(index) < 64 || input.charCodeAt(index) > 126)
      ) {
        index += 1
      }
      continue
    }
    output += input[index]
  }
  return output
}

function redactStartupLog(input: string): string {
  return stripAnsiControlSequences(input)
    .replaceAll(
      /([?&](?:auth|credential|key|password|secret|token)[^=\s&#]*=)[^&#\s]*/giu,
      '$1[REDACTED]'
    )
    .replaceAll(/(https?:\/\/)[^@\s/:]+:[^@\s/]*@/giu, '$1[REDACTED]@')
    .replaceAll(
      /\b([A-Z][A-Z0-9_]*(?:AUTH|CREDENTIAL|KEY|PASSWORD|SECRET|TOKEN)[A-Z0-9_]*)\s*=\s*[^\s]+/gu,
      '$1=[REDACTED]'
    )
}

function toArtifactLabel(input: string | undefined): string {
  const normalized = (input ?? 'game')
    .normalize('NFKC')
    .replaceAll(/[^a-z0-9_-]+/giu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .slice(0, 80)
  return normalized || 'game'
}

function sanitizeLocalDevUrl(input: string): URL {
  const url = new URL(input)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('VALIDATION', `游戏 dev server 返回了不支持的协议：${url.protocol}`)
  }
  if (
    url.hostname !== 'localhost' &&
    url.hostname !== '127.0.0.1' &&
    url.hostname !== '[::1]' &&
    url.hostname !== '::1'
  ) {
    throw new AppError(
      'PERMISSION',
      `游戏 dev server 必须绑定 loopback；拒绝打开 ${url.hostname}。`
    )
  }
  if (url.username || url.password) {
    throw new AppError('PERMISSION', '游戏 dev server URL 不得携带用户名或密码。')
  }
  for (const key of url.searchParams.keys()) {
    if (SensitiveUrlKeyPattern.test(key)) {
      throw new AppError('PERMISSION', `游戏 dev server URL 不得把凭据放进查询参数：${key}。`)
    }
  }
  if (url.hash) {
    throw new AppError(
      'PERMISSION',
      '游戏 dev server URL 不得携带片段；场景身份只走受控 velarosScene 参数。'
    )
  }
  return url
}

async function waitForDelay(ms: number, signal: AbortSignal): Promise<void> {
  await TimerScope.sleep(ms, {
    label: 'DesktopGameToolContext.waitForDelay',
    signal,
  })
}

interface BuildDesktopGameToolContextArgs {
  readonly abortSignal: AbortSignal
  readonly approval: ToolContext['approval']
  readonly browserActionPolicy?: BrowserActionPolicyConfig
  readonly browserRuntime?: ToolBrowserRuntimeApi
  readonly sessionId: string
  readonly system: ToolContext['system']
  readonly workspace: ToolContext['workspace']
}

export interface DesktopGameStageSnapshot {
  readonly sessionId: string
  /** 三态：从未启动 / 正在跑 / 跑过又停了。判据见 ipc 契约的 GameRuntimeStatus。 */
  readonly status: GameRuntimeStatus
  readonly running: boolean
  readonly url: Nullable<string>
}

type DesktopGameStageListener = (snapshot: DesktopGameStageSnapshot) => void

/**
 * A game runtime outlives one Agent turn, while approval and cancellation are
 * turn-scoped. Keep the owned process/page stable and refresh only the host
 * execution ports before each tool lookup.
 */
class DesktopGameHostContext {
  public constructor(private current: BuildDesktopGameToolContextArgs) {}

  public update(next: BuildDesktopGameToolContextArgs): void {
    this.current = next
  }

  public get(): BuildDesktopGameToolContextArgs {
    return this.current
  }
}

class DesktopGameManagedProcess implements GameManagedDevProcess {
  public constructor(
    private readonly commandResult: Awaited<ReturnType<ToolContext['workspace']['runCommand']>>,
    private readonly host: DesktopGameHostContext,
    private readonly requestedPort: number
  ) {}

  public async waitUntilReady(options: {
    readonly timeoutMs: number
    readonly readyText?: string
  }) {
    const abortSignal = this.host.get().abortSignal
    const startedAt = Date.now()
    const deadline = startedAt + options.timeoutMs
    const readyText = options.readyText?.trim() || null
    if (readyText && readyText.length > 512) {
      throw new AppError('VALIDATION', 'dev.server.readyText 超过 512 字符上限。')
    }

    let startupLog = `${this.commandResult.stdout}\n${this.commandResult.stderr}`
    while (Date.now() < deadline) {
      abortSignal.throwIfAborted()
      const logPath = this.commandResult.backgroundProcess?.logPath
      if (logPath) {
        const diskLog = await readDesktopGameLogTail(logPath, MaxStartupLogChars)
        if (diskLog) startupLog = diskLog
      }
      const url = this.findReadyUrl(startupLog, readyText)
      if (url)
        return {
          url: url.toString(),
          port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
          readyMs: Date.now() - startedAt,
          compileErrors: [],
          runtimeErrors: [],
          startupLogTail: redactStartupLog(startupLog).slice(-16_000),
        }
      await waitForDelay(100, abortSignal)
    }

    const message = `等待游戏 dev server 就绪超时（${options.timeoutMs}ms）。`
    const now = Date.now()
    return {
      url: `http://127.0.0.1:${this.requestedPort}`,
      port: this.requestedPort,
      readyMs: now - startedAt,
      compileErrors: [
        {
          signature: revisionFor(message),
          message,
          source: 'compile' as const,
          count: 1,
          firstAt: now,
          lastAt: now,
        },
      ],
      runtimeErrors: [],
      startupLogTail: redactStartupLog(startupLog).slice(-16_000),
    }
  }

  public async stop(force: boolean): Promise<{ readonly exitCode?: number }> {
    const process = this.commandResult.backgroundProcess
    const command = force
      ? (process?.forceTerminateCommand ?? process?.terminateCommand)
      : process?.terminateCommand
    const fallback = process?.fallbackTerminateCommand
    if (!command && !fallback) return {}

    const cleanupTimers = new TimerScope({
      name: 'DesktopGameManagedProcess.stop',
    })
    const runTerminate = (terminateCommand: string, signal: AbortSignal) =>
      this.host.get().workspace.runCommand(
        terminateCommand,
        {
          cwd: this.commandResult.cwd,
          timeoutMs: 10_000,
          background: false,
          maxOutputChars: 4_000,
        },
        true,
        signal
      )
    try {
      return await cleanupTimers.withTimeout(
        12_000,
        async (cleanupSignal) => {
          let result = await runTerminate(command ?? fallback ?? '', cleanupSignal)
          if (!result.success && fallback && fallback !== command) {
            result = await runTerminate(fallback, cleanupSignal)
          }
          return result.exitCode === null ? {} : { exitCode: result.exitCode }
        },
        {
          label: 'game-process-cleanup',
          timeoutMessage: '游戏进程清理超过 12 秒。',
        }
      )
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
      ) {
        throw new AppError('TIMEOUT', '游戏进程清理超过 12 秒。', error)
      }
      throw error
    } finally {
      cleanupTimers.dispose()
    }
  }

  private findReadyUrl(log: string, readyText: string | null): URL | null {
    const normalizedLog = stripAnsiControlSequences(log)
    const defaultMatch = normalizedLog.match(
      /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:\/[^\s]*)?/u
    )
    if (readyText) {
      if (!normalizedLog.includes(readyText)) return null
      return sanitizeLocalDevUrl(defaultMatch?.[0] ?? `http://127.0.0.1:${this.requestedPort}`)
    }
    return defaultMatch?.[0] ? sanitizeLocalDevUrl(defaultMatch[0]) : null
  }
}

class DesktopGameProcessHost implements GameApprovedProcessHost {
  public constructor(private readonly host: DesktopGameHostContext) {}

  public async startApproved(
    request: Parameters<GameApprovedProcessHost['startApproved']>[0]
  ): Promise<GameManagedDevProcess> {
    const { abortSignal, approval, system, workspace } = this.host.get()
    if (request.permission !== 'process:exec') {
      throw new AppError('PERMISSION', '游戏运行请求缺少 process:exec 权限身份。')
    }
    if (!system.canStartBackgroundCommands()) {
      throw new AppError('PERMISSION', '当前运行模式不允许启动长期后台命令。')
    }

    const plan = analyzeCommandExecution(request.command)
    if (plan.isDangerous) {
      await approval.awaitConfirmation(
        buildBackgroundCommandConfirmationMessage(request.command, plan, request.cwd, true),
        abortSignal,
        {
          approvalRisk: 'high',
          riskScope: 'game-dev-server:dangerous-command',
          requireManualApproval: true,
        }
      )
    }

    const result = await workspace.runCommand(
      request.command,
      {
        cwd: request.cwd,
        timeoutMs: 5_000,
        background: true,
        maxOutputChars: 16_000,
      },
      plan.isDangerous,
      abortSignal
    )
    if (!result.backgroundProcess?.pid) {
      throw new AppError(
        'PLATFORM',
        `游戏 dev server 未返回受管后台进程。\n${result.stderr || result.stdout}`
      )
    }
    return new DesktopGameManagedProcess(result, this.host, request.requestedPort)
  }
}

class DesktopGamePageHost implements GameRuntimePageHost {
  private context: Nullable<BrowserSiteContext> = null
  /** 本会话跑过至少一次；只增不减（用于把「从未启动」与「已停止」分开）。 */
  private hasEverRun = false
  private overlayVisible = true
  private activeBrowserRuntime: ToolBrowserRuntimeApi | null = null
  private selectionPoll: TimerScope | null = null
  private lastSelectionId: string | null = null

  public constructor(
    private readonly host: DesktopGameHostContext,
    private readonly browserSessionId: string,
    private readonly projectRoot: string,
    private readonly artifactRoot: string,
    private readonly onStateChanged: () => void,
    private readonly onSelectionChanged: (entityId: string | null) => void
  ) {}

  public async open(input: { readonly url: string; readonly scene: string }): Promise<void> {
    await this.enforcePolicy({
      action: 'navigate.goto',
      aliases: ['navigate', 'game.run'],
      label: 'open game runtime',
    })
    const { abortSignal, browserRuntime } = this.host.get()
    if (!browserRuntime) {
      throw new AppError('PERMISSION', '当前会话没有注入 BrowserRuntime；游戏页面默认拒绝启动。')
    }
    const url = sanitizeLocalDevUrl(input.url)
    url.searchParams.set('velarosScene', input.scene)
    await prepareDesktopGameArtifactRoot(this.projectRoot, this.artifactRoot)
    const context = {
      url: url.toString(),
      workspaceRoot: this.artifactRoot,
    }
    await browserRuntime.openPage(this.browserSessionId, context, abortSignal)
    await browserRuntime.showPage(this.browserSessionId, context, abortSignal)
    this.activeBrowserRuntime = browserRuntime
    this.context = context
    this.hasEverRun = true
    this.overlayVisible = true
    this.onStateChanged()

    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      try {
        const ready = await this.evaluate<boolean>('Boolean(window.__velarosGame)')
        if (ready) {
          this.startSelectionPolling()
          return
        }
      } catch {
        // arch-guard:silent-catch-ok 页面仍可能在编译或导航；就绪轮询会在下个间隔重试。
      }
      await waitForDelay(100, abortSignal)
    }
    throw new AppError('PLATFORM', '游戏页面已打开，但 window.__velarosGame 未在 15 秒内就绪。')
  }

  public async close(): Promise<void> {
    const browserRuntime = this.activeBrowserRuntime ?? this.host.get().browserRuntime
    this.context = null
    this.selectionPoll?.dispose()
    this.selectionPoll = null
    this.lastSelectionId = null
    this.activeBrowserRuntime = null
    this.overlayVisible = true
    this.onStateChanged()
    if (browserRuntime) {
      await browserRuntime.closeSession(this.browserSessionId)
    }
  }

  public getSnapshot(sessionId: string): DesktopGameStageSnapshot {
    const running = isNotNull(this.context)
    return {
      sessionId,
      // 「停了」必须先跑过：没跑过就是 idle，否则从未启动的会话会被显示成「已停止」。
      status: running ? 'running' : this.hasEverRun ? 'stopped' : 'idle',
      running,
      url: toNullable(this.context?.url),
    }
  }

  public async attach(webContentsId: number): Promise<void> {
    const runtime = this.requireBrowserRuntime()
    const context = this.requireContext()
    if (!runtime.presentPage) {
      throw new AppError('UNAVAILABLE', '当前 BrowserRuntime 不支持内嵌游戏舞台。')
    }
    await runtime.presentPage(this.browserSessionId, context, webContentsId, undefined)
  }

  public async detach(): Promise<void> {
    if (!this.context) return
    await this.requireBrowserRuntime().hideSession(this.browserSessionId)
  }

  public async screenshot(request: Parameters<GameRuntimePageHost['screenshot']>[0]) {
    await this.enforcePolicy({
      action: 'screenshot',
      aliases: ['capture_screenshot', 'game.screenshot'],
    })
    const overlay = request.overlay ?? true
    if (overlay !== this.overlayVisible) {
      await this.evaluate(`window.__velarosGame?.setOverlayVisible(${JSON.stringify(overlay)})`)
      this.overlayVisible = overlay
    }
    if ((request.waitFrames ?? 0) > 0) {
      await this.evaluate(
        `window.__velarosGame?.input([], ${JSON.stringify({
          settleFrames: request.waitFrames,
        })})`
      )
    }
    const context = this.requireContext()
    const label = toArtifactLabel(request.label)
    const { abortSignal } = this.host.get()
    const artifact = await this.requireBrowserRuntime().captureScreenshot(
      this.browserSessionId,
      context,
      {
        path: `artifacts/screenshots/${label}-${Date.now()}.png`,
        ...(request.region ? { region: request.region } : {}),
        includeModelImage: true,
      },
      abortSignal
    )
    return {
      path: artifact.path,
      width: artifact.width,
      height: artifact.height,
      capturedAt: artifact.capturedAt,
      overlay,
    }
  }

  public async query(request: Parameters<GameRuntimePageHost['query']>[0]) {
    await this.enforcePolicy({
      action: 'evaluate',
      aliases: ['game.query'],
    })
    const result = await this.evaluate<unknown>(
      `window.__velarosGame?.query(${JSON.stringify(request)})`
    )
    if (!result || typeof result !== 'object' || !('select' in result)) {
      throw new AppError('PLATFORM', '游戏运行时 query 没有返回结构化状态；请重启 game_run。')
    }
    return result as Awaited<ReturnType<GameRuntimePageHost['query']>>
  }

  public async input(
    steps: Parameters<GameRuntimePageHost['input']>[0],
    options?: Parameters<GameRuntimePageHost['input']>[1]
  ) {
    await this.enforcePolicy({
      action: 'game.input',
      aliases: ['key', 'mouse', 'evaluate'],
    })
    const result = await this.evaluate<unknown>(
      `window.__velarosGame?.input(${JSON.stringify(steps)}, ${JSON.stringify(options ?? {})})`
    )
    if (!result || typeof result !== 'object' || !('appliedSteps' in result)) {
      throw new AppError('PLATFORM', '游戏运行时 input 没有返回结构化结果；请重启 game_run。')
    }
    return result as Awaited<ReturnType<GameRuntimePageHost['input']>>
  }

  private async evaluate<T>(
    script: string,
    abortSignal: AbortSignal | null = this.host.get().abortSignal
  ): Promise<T> {
    const result = await this.requireBrowserRuntime().evaluateScript(
      this.browserSessionId,
      this.requireContext(),
      {
        script,
        mode: 'expression',
        timeoutMs: 15_000,
        maxResultChars: 200_000,
      },
      toOptional(abortSignal)
    )
    if (!result.ok) {
      throw new AppError('PLATFORM', result.error?.message ?? '游戏页面求值失败。')
    }
    return result.result as T
  }

  private startSelectionPolling(): void {
    this.selectionPoll?.dispose()
    const timers = new TimerScope({ name: 'DesktopGamePageHost.selection' })
    this.selectionPoll = timers
    timers.every(
      400,
      () => {
        void this.pollSelection()
      },
      { unref: true }
    )
    void this.pollSelection()
  }

  private async pollSelection(): Promise<void> {
    if (!this.context) return
    try {
      const result = await this.evaluate<{
        select?: string
        entity?: { id?: unknown } | null
      }>(`window.__velarosGame?.query({ select: 'selection' })`, null)
      const entityId =
        result?.entity && typeof result.entity.id === 'string' ? result.entity.id : null
      if (entityId === this.lastSelectionId) return
      this.lastSelectionId = entityId
      this.onSelectionChanged(entityId)
    } catch {
      // arch-guard:silent-catch-ok page readiness/teardown races are retried by the poll.
    }
  }

  private requireContext(): BrowserSiteContext {
    if (this.context) return this.context
    throw new AppError('VALIDATION', '游戏页面尚未打开；请先调用 game_run。')
  }

  private requireBrowserRuntime(): ToolBrowserRuntimeApi {
    const browserRuntime = this.activeBrowserRuntime ?? this.host.get().browserRuntime
    if (browserRuntime) return browserRuntime
    throw new AppError('PERMISSION', '当前会话没有注入 BrowserRuntime；游戏页面操作默认拒绝。')
  }

  private async enforcePolicy(request: BrowserActionPolicyRequest): Promise<void> {
    const { abortSignal, approval, browserActionPolicy } = this.host.get()
    const decision = checkBrowserActionPolicy(browserActionPolicy, request)
    if (decision.kind === 'allow') return
    if (decision.kind === 'deny') {
      throw new AppError('PERMISSION', decision.reason ?? '浏览器动作被策略拒绝。')
    }
    await approval.awaitConfirmation(
      decision.reason ?? `浏览器动作需要确认：${decision.action}`,
      abortSignal,
      {
        approvalRisk: 'high',
        riskScope: `game-browser-action:${decision.matchedAction ?? decision.action}`,
      }
    )
  }
}

interface CachedGameCapability {
  readonly capability: GameCapability
  readonly host: DesktopGameHostContext
  projectFingerprint: string
  readonly projectRoot: string
  readonly runtimeEnabled: boolean
  /**
   * 本条缓存是不是「工程还没建」那一档。
   *
   * 必须参与复用判定：自举档的能力对象没有运行端口也没有 `updateProjectFromText`，
   * 工程真的落盘后光靠指纹比较会走到「运行时未启用 → 认指纹、返回旧能力」那条分支，
   * 于是 game_run 永远不可用。档位变化即整条重建。
   */
  readonly bootstrap: boolean
  readonly pageHost?: DesktopGamePageHost
}

/** 自举档的工程指纹哨兵：与任何真实工程文本的 sha256 都不会相等。 */
const GameBootstrapProjectFingerprint = 'bootstrap'

/**
 * 后期绑定的 game 工具端口 —— **本文件最重要的一段，删了 game 空间就不可用**。
 *
 * ## 为什么必须是门面而不是直接回能力对象
 * agent runner **一个 run 只装配一次 ToolContext**（`AgentRunner` 的 `buildToolContext`），
 * 而 `ToolGameApi` 是被 `Object.freeze` 的。于是「装配那一刻的档位」会被冻进整个 run：
 * 空 game 根上第一次装配拿到的是自举档（`isProjectAvailable() === false`、runtime 是不可用端口），
 * 模型接着用 `game_scene_edit` 把 `game.project.json` 建出来——**同一个 run 里** `game_run` 拿到的
 * 仍然是那份不可用 runtime，于是「建完工程还是跑不起来」，只能等用户再发一条消息。
 * 指挥官验收清单第 1 项（建工程 → 写场景 → game_run → 舞台出画面）在单次 run 内因此必然走不通。
 *
 * 门面把「解析档位」推迟到**每次访问**：`ctx.game` 的身份稳定（可以被解构、被冻结地传下去），
 * 而背后的能力对象可以在 run 内从自举档翻成就绪档。
 *
 * ## 为什么不能只把 `isProjectAvailable` 改成实时读盘
 * 那只修好了「看得见」，没修好「跑得动」：自举档的 `runtime` 是 `UnavailableGameRuntime` 实例，
 * 端口对象本身要换掉才行。所以逐格转发，而不是只放开一个谓词。
 *
 * ## 转发是逐方法写死的（不用 Proxy）
 * 端口成员是闭集且很小（编辑 2 个 + 运行 7 个）。`Proxy` 能少写十行，但会让「哪些成员被转发」
 * 变成运行期才知道的事，也让类型收窄失效——这一层的全部价值就是可读且可静态检查。
 */
function createLateBoundGameToolApi(resolve: () => ToolGameApi): ToolGameApi {
  const api: ToolGameApi = {
    isProjectAvailable: () => resolve().isProjectAvailable(),
    editor: {
      isAvailable: () => resolve().editor.isAvailable(),
      edit: (request) => resolve().editor.edit(request),
    },
    runtime: {
      isAvailable: () => resolve().runtime.isAvailable(),
      isRunning: () => resolve().runtime.isRunning(),
      run: (request) => resolve().runtime.run(request),
      stop: (force) => resolve().runtime.stop(force),
      screenshot: (request) => resolve().runtime.screenshot(request),
      query: (request) => resolve().runtime.query(request),
      input: (steps, options) => resolve().runtime.input(steps, options),
    },
  }
  return Object.freeze(api)
}

export class DesktopGameToolContext {
  private readonly capabilities = new Map<string, CachedGameCapability>()
  private readonly unavailable = createGameCapability()
  private readonly stageListeners = new Set<DesktopGameStageListener>()
  private nextCapabilityGeneration = 0
  private isActive: () => boolean = () => true
  private turnContext: GameTurnContextCoordinator | null = null

  public setActivationResolver(resolve: () => boolean): void {
    this.isActive = resolve
  }

  public setTurnContextCoordinator(coordinator: GameTurnContextCoordinator): void {
    this.turnContext = coordinator
  }

  /**
   * 本轮的 game 工具端口。
   *
   * 回的是**后期绑定门面**（见 {@link createLateBoundGameToolApi}）：`ctx.game` 一个 run 只装一次，
   * 而档位可以在 run 内翻转（模型先建工程、紧接着要跑）。门面内按 run 记一次解析结果，只有
   * 「自举档 + 工程清单已经落盘」这一种情形才复检重建——已就绪档在 run 内不重复读盘，
   * 那会是每轮几十次同步文件读，且行为与改动前逐字节一致（工程文本变化仍由下一个 run 的
   * 完整装载按指纹捕获）。
   */
  public buildGame(args: BuildDesktopGameToolContextArgs): ToolGameApi {
    // 立刻解析一次：与改动前同频（每个 run 一次完整装载 + `host.update(args)`），于是不经工具的
    // 路径（舞台挂载、状态快照）照样拿到**本轮**的宿主上下文，而不是上一轮残留的。
    let resolved = this.resolveGameToolApi(args)
    return createLateBoundGameToolApi(() => {
      // run 内唯一需要复检的档位跃迁：自举 → 就绪。已就绪档不重复读盘。
      if (this.hasBootstrapBeenSuperseded(args.sessionId))
        resolved = this.resolveGameToolApi(args)
      return resolved
    })
  }

  /** 本轮已解析出的自举档是否已被落盘的工程清单顶掉（唯一需要 run 内复检的档位跃迁）。 */
  private hasBootstrapBeenSuperseded(sessionId: string): boolean {
    const cached = this.capabilities.get(sessionId)
    if (!cached?.bootstrap) return false
    return hasDesktopGameProjectManifest(cached.projectRoot)
  }

  private resolveGameToolApi(args: BuildDesktopGameToolContextArgs): ToolGameApi {
    if (!this.isActive()) {
      void this.disposeSession(args.sessionId)
      return this.unavailable.toolApi
    }
    const requestedProjectRoot = args.workspace.getRootPath()?.trim()
    if (!requestedProjectRoot) return this.unavailable.toolApi

    let source: ReturnType<typeof loadDesktopGameProjectSource>
    try {
      source = loadDesktopGameProjectSource(requestedProjectRoot)
    } catch {
      // arch-guard:silent-catch-ok 非游戏根或不可信工程清单按能力不可用处理，工具目录保持 fail-closed。
      return this.unavailable.toolApi
    }
    if (!source) return this.unavailable.toolApi
    const { documents, projectFile, projectRoot } = source
    const projectText = source.status === 'ready' ? source.projectText : null
    const bootstrap = !isPresent(projectText)

    const projectFingerprint = isPresent(projectText)
      ? revisionFor(projectText)
      : GameBootstrapProjectFingerprint
    const cached = this.capabilities.get(args.sessionId)
    const runtimeEnabled = Boolean(args.browserRuntime) && !bootstrap
    if (
      cached?.projectRoot === projectRoot &&
      cached.runtimeEnabled === runtimeEnabled &&
      cached.bootstrap === bootstrap
    ) {
      cached.host.update(args)
      if (cached.projectFingerprint === projectFingerprint) return cached.capability.toolApi
      if (isPresent(projectText) && cached.capability.updateProjectFromText) {
        try {
          cached.capability.updateProjectFromText(projectText, projectFile)
          cached.projectFingerprint = projectFingerprint
          return cached.capability.toolApi
        } catch {
          // arch-guard:silent-catch-ok 更新失败会在下方 fail-closed 重建，不保留陈旧运行态。
          // Fall through to a fail-closed rebuild. A malformed project must not
          // leave a previously valid runtime visible with stale configuration.
        }
      } else if (!runtimeEnabled) {
        cached.projectFingerprint = projectFingerprint
        return cached.capability.toolApi
      }
    }
    if (cached) {
      cached.host.update(args)
      void cached.capability.toolApi.runtime.stop().catch(() => undefined)
      this.capabilities.delete(args.sessionId)
    }

    const host = new DesktopGameHostContext(args)
    let capability: GameCapability
    let pageHost: DesktopGamePageHost | undefined
    if (!runtimeEnabled || !isPresent(projectText)) {
      // 自举档（工程清单还不存在）与「无浏览器运行时」共用这条装配：语义编辑器可用、运行端口
      // 缺省 fail-closed。`isProjectAvailable` 按档如实回答——自举档回 false，于是 game_run 一族
      // 在发现层带「缺工程」原因出现（不再隐身），而唯一的出路 game_scene_edit 照常可调。
      capability = createGameCapability({
        isProjectAvailable: () => !bootstrap,
        editor: createGameManifestEditor(documents),
      })
    } else {
      try {
        const capabilityGeneration = ++this.nextCapabilityGeneration
        pageHost = new DesktopGamePageHost(
          host,
          `${args.sessionId}:game:${capabilityGeneration}`,
          projectRoot,
          join(projectRoot, '.velaros', 'game-runtime'),
          () => this.emitStageSnapshot(args.sessionId),
          (entityId) => this.turnContext?.observeSelection(args.sessionId, entityId)
        )
        const observer: GameRuntimeObserver = {
          onRun: (result) => {
            this.turnContext?.observeRun(args.sessionId, result)
            this.emitStageSnapshot(args.sessionId)
          },
          onStop: (result) => {
            this.turnContext?.observeStop(args.sessionId, result)
            this.emitStageSnapshot(args.sessionId)
          },
          onQuery: (request, result) =>
            this.turnContext?.observeQuery(args.sessionId, request, result),
          onInput: (result) => this.turnContext?.observeInput(args.sessionId, result),
        }
        capability = createGameProjectCapabilityFromText({
          projectRoot,
          projectText,
          sourceName: projectFile,
          documents,
          processHost: new DesktopGameProcessHost(host),
          pageHost,
          observer,
        })
      } catch {
        // arch-guard:silent-catch-ok 运行端口组装失败时只保留语义编辑能力，运行能力默认拒绝。
        capability = createGameCapability({
          isProjectAvailable: () => true,
          editor: createGameManifestEditor(documents),
        })
      }
    }
    this.capabilities.set(args.sessionId, {
      capability,
      host,
      projectFingerprint,
      projectRoot,
      runtimeEnabled,
      bootstrap,
      ...(pageHost ? { pageHost } : {}),
    })
    return capability.toolApi
  }

  public getStageSnapshot(sessionId: string): DesktopGameStageSnapshot {
    return (
      this.capabilities.get(sessionId)?.pageHost?.getSnapshot(sessionId) ?? {
        sessionId,
        // 没有 pageHost = 这条会话还没组装过运行端口，也就从未启动过。
        status: 'idle',
        running: false,
        url: null,
      }
    )
  }

  public async attachStage(sessionId: string, webContentsId: number): Promise<void> {
    if (!this.isActive()) {
      throw new AppError('PERMISSION', '游戏 mod 未启用，不能挂载游戏舞台。')
    }
    const pageHost = this.capabilities.get(sessionId)?.pageHost
    if (!pageHost) throw new AppError('UNAVAILABLE', '游戏尚未运行；请先调用 game_run。')
    await pageHost.attach(webContentsId)
  }

  public async detachStage(sessionId: string): Promise<void> {
    await this.capabilities.get(sessionId)?.pageHost?.detach()
  }

  public subscribeStage(listener: DesktopGameStageListener): () => void {
    this.stageListeners.add(listener)
    return () => this.stageListeners.delete(listener)
  }

  public async disposeSession(sessionId: string): Promise<void> {
    const cached = this.capabilities.get(sessionId)
    this.capabilities.delete(sessionId)
    this.turnContext?.clearSession(sessionId)
    if (cached) await cached.capability.toolApi.runtime.stop(true).catch(() => undefined)
    this.emitStageSnapshot(sessionId)
  }

  public async disposeAll(): Promise<void> {
    await Promise.all(
      [...this.capabilities.keys()].map((sessionId) => this.disposeSession(sessionId))
    )
  }

  private emitStageSnapshot(sessionId: string): void {
    const snapshot = this.getStageSnapshot(sessionId)
    for (const listener of this.stageListeners) {
      try {
        listener(snapshot)
      } catch {
        // arch-guard:silent-catch-ok listeners cannot affect runtime cleanup.
      }
    }
  }
}
