import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { createManualApprovalOptions } from '@velaros-ai/agent/tool-contract'
import {
  type BrowserActionPolicyConfig,
  type BrowserActionPolicyRequest,
  type BrowserSiteContext,
  checkBrowserActionPolicy,
} from '@velaros-ai/browser/core'
import {
  isEmpty,
  isNotNull,
  isPlainObject,
  isPresent,
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
// 内置运行时的**字节**：`@velaros-ai/game` 构建期把浏览器产物再发一份成普通 ESM 模块，
// 于是 electron-vite 与 devFast 的 esbuild 都只是在解析一个平常的 import（判据见包内
// `scripts/emitBrowserPageSource.mjs`）。这段代码跑在被服务的页面里，不在主进程里。
import { GameBrowserPageScript } from '@velaros-ai/game/browser/page-source'
import {
  createGameCapability,
  createGameManifestEditor,
  createGameProjectCapabilityFromText,
  type GameApprovedProcessHost,
  GameBuiltinHostBootErrorKey,
  type GameCapability,
  type GameDevServerStartupOutcome,
  type GameManagedDevProcess,
  type GameProjectOverview,
  type GameRuntimeObserver,
  type GameRuntimePageHost,
  isGamePageHostTimeout,
} from '@velaros-ai/game/composition'
import type { GameTurnContextCoordinator } from '@velaros-ai/game/composition/turn-context'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
} from '@velaros-ai/project'
import electron from 'electron'

import type {
  GameRuntimeState,
  GameStageDebugSnapshot,
  GameStageDevCommandCheck,
  GameStageProjectOverview,
  GameStageScreenshotResult,
  GameStageSnapshot,
} from '@velaros/ipc'

import {
  createDesktopGameFileReader,
  type DesktopGameDevCommandProbe,
  hasDesktopGameProjectManifest,
  loadDesktopGameProjectSource,
  prepareDesktopGameArtifactRoot,
  probeDesktopGameDevCommand,
  readDesktopGameLogTail,
  readDesktopGameProjectOverview,
} from '../../storage/game/GameProjectStore'
import { processIdentityStore } from '../../system/storage/process/ProcessIdentity'
import type { ToolBrowserRuntimeApi, ToolContext } from '../../tools/ToolTypes'

type ToolGameApi = GameCapability['toolApi']

const MaxStartupLogChars = 64 * 1024
const SensitiveUrlKeyPattern = /(?:auth|credential|key|password|secret|token)/iu
/** 调试抽屉一次取多少条；抽屉是「看一眼」不是「导出全量」，越界部分由 total 如实标出。 */
const StageDebugEntityLimit = 200
const StageDebugErrorLimit = 50
/** 开页面前等舞台交出容器的上界；见 {@link DesktopGamePageHost.awaitStageTarget}。 */
const StageTargetWaitMs = 3_000

/** 包内摘要 → IPC 契约。扁平化只是为了让渲染层不必知道 game 包的类型形状。 */
function toStageProjectOverview(overview: GameProjectOverview): GameStageProjectOverview {
  return {
    name: overview.name,
    canvasWidth: overview.canvas.width,
    canvasHeight: overview.canvas.height,
    pixelArt: overview.pixelArt,
    entrySceneId: overview.entrySceneId,
    scenes: overview.scenes.map((scene) => ({
      id: scene.id,
      path: scene.path,
      title: scene.title,
      entityCount: scene.entityCount,
    })),
    unreadableScenePaths: [...overview.unreadableScenePaths],
    prefabCount: overview.prefabCount,
    devCommand: overview.devCommand,
    devPort: overview.devPort,
  }
}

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

/**
 * 页面求值回来的**结构化结果**判定：query / 舞台只读通道 / input 三处共用一份（守卫单源）。
 *
 * 刻意不做类型收窄：收窄成 `Record<string, unknown>` 会挡住随后那次从 `unknown` 到具体结果
 * 类型的单 `as`，而双 cast 全仓禁绝。这里只回答「是不是结构化结果」，不回答「是哪一种」。
 */
function assertStructuredGamePageResult(value: unknown, field: string, operation: string): void {
  if (isPlainObject(value) && field in value) return
  throw new AppError('PLATFORM', `游戏运行时 ${operation} 没有返回结构化结果；请重启 game:run。`)
}

async function waitForDelay(ms: number, signal: AbortSignal): Promise<void> {
  await TimerScope.sleep(ms, {
    label: 'DesktopGameToolContext.waitForDelay',
    signal,
  })
}

/** 直接跑的脚本文件（`server.ts` / `dev.mjs`）——它不查 scripts 表，所以体检不该管。 */
const ScriptFileExtensionPattern = /\.[cm]?[jt]sx?$/u
/**
 * package.json 脚本名的**正字母表**：字母数字加 `_ - : . @`（`build:web`、`@scope/x` 里的 `@`）。
 *
 * 判据取「正表」而不是「黑名单」，是这条函数前两版共同的病根：黑名单每漏一个字符就多一次误杀，
 * 而每一次误杀都长得像一条新 bug（`[\w:@./-]+` 漏了 `run` 必需性，`\S+` 漏了 shell 元字符）。
 * 表外出现任何字符 = 这已经不是一个光秃秃的脚本名（管道、逻辑与、重定向、变量展开、空格转义…），
 * 一律回 null 放行——体检不是权限门。
 */
const PackageScriptNameAlphabet = /^[\w:@.-]+$/u

/**
 * `<包管理器> run <脚本>` 形态的 dev server 命令 → 脚本名。拿不准一律回 null。
 *
 * ## 判决（第七/八轮，同族实测五连误杀）
 * 体检不是权限门：**它唯一的正当作用是替掉一次注定的失败等待**，所以任何「看着像但说不准」的
 * 形状都必须放行。历史误杀：
 *  - `bun run server.ts` / `bun run ./scripts/dev.ts` —— 直接跑文件是 bun 的正规用法；
 *  - `pnpm dlx vite` / `npm exec vite` —— `run` 曾经可选，于是子命令被当成脚本名；
 *  - `bun install && bun run dev` —— 锚在开头，捕到 `install`；
 *  - **`bun run dev&&echo x`** —— 第七轮换成 `\S+` 后捕到 `dev&&echo`，硬拒；旧版反而在 `&` 处停住；
 *  - **`bun run "dev"`** —— 捕到带引号的 `"dev"`，错误正文插值后读作「scripts 里没有 ""dev""」。
 *
 * 现在只认**显式** `run`，剥掉一层配对引号，再拿 {@link PackageScriptNameAlphabet} 正表核对，
 * 最后排掉脚本文件形态。漏掉裸形态（`yarn dev`）是刻意的：那一档与子命令长得一模一样，
 * 而它本来也有兜底——进程 50ms 就退，存活探针立刻判出真实错误，不会退化成 60 秒静默超时。
 */
function packageScriptNameOf(command: string): Nullable<string> {
  const captured = /^\s*(?:bun|npm|pnpm|yarn)\s+run\s+(\S+)/u.exec(command)?.[1]
  if (!captured) return null
  const script = /^(["'])(.*)\1$/u.exec(captured)?.[2] ?? captured
  if (!PackageScriptNameAlphabet.test(script)) return null
  if (script.startsWith('.') || script.startsWith('-')) return null
  if (ScriptFileExtensionPattern.test(script)) return null
  return script
}

/**
 * dev server 命令的体检判词 —— **开跑门与舞台清单共用的唯一判据**。
 *
 * 判决（第六轮）：真机上空工程根建出来的工程只有清单文件，`bun run dev` 50ms 就退，宿主却盯着
 * 日志等满 60 秒再回一句「游戏编译失败：等待就绪超时」——错的类型、零可执行信息、每次重试再烧
 * 60 秒。所以要在 spawn 之前**点名缺什么**。
 *
 * 判决（第十二轮，界面重构那一批）：这份判据必须只有一份。上一版舞台自己又判了一次「没有
 * package.json 就不能跑」，比这里更严——工程写 `python3 -m http.server` 时启动键被永久藏起来，
 * 而同一条命令走 `game:run` 照常 spawn。函数化之后，{@link assertDevCommandRunnable} 与舞台
 * 体检读的是同一个返回值，想分叉都分叉不了。
 *
 * 判决（本轮，运行时投递）：**缺省不再是一条命令**。`dev.server.command` 缺席 = 走宿主内置
 * 静态服务（工程只出清单，不需要 package.json、不需要装依赖、不需要联网），于是判词多一档
 * `builtin-host`，而且它是最常见的那一档。语义跟着改的是**这一个函数**——开跑门与舞台体检
 * 都读它的返回值，界面侧一处都不用再判。
 *
 * 其余四档不动，仍只在**确定**的两档拦（`package-manifest-missing` / `script-missing`）：
 * 命令形态不认识、脚本表读不出来一律放行——体检不是权限门。
 */
function resolveGameDevCommandCheck(
  command: Nullable<string>,
  probe: DesktopGameDevCommandProbe
): GameStageDevCommandCheck {
  if (!isPresent(command)) return { kind: 'builtin-host' }
  const script = packageScriptNameOf(command)
  if (!script) return { kind: 'not-package-script' }
  if (!probe.hasPackageManifest) return { kind: 'package-manifest-missing', script }
  if (isEmpty(probe.scriptNames)) return { kind: 'scripts-unknown', script }
  if (probe.scriptNames.includes(script)) return { kind: 'script-present', script }
  return { kind: 'script-missing', script, available: probe.scriptNames }
}

/**
 * 开跑门：把 {@link resolveGameDevCommandCheck} 的两档拦截判词翻成给模型看的可执行错误。
 *
 * 只在「工程自己声明了命令」那条路上被调用（内置服务那条路没有命令可体检），
 * 所以入参仍是 `string`——判词那一格的闭集扩展不该把这里也变成 Nullable。
 */
async function assertDevCommandRunnable(command: string, cwd: string): Promise<void> {
  const probe = await probeDesktopGameDevCommand(cwd)
  const check = resolveGameDevCommandCheck(command, probe)
  if (check.kind !== 'package-manifest-missing' && check.kind !== 'script-missing') return

  const installHint = probe.hasNodeModules
    ? ''
    : '\n另外：工程根还没有 node_modules，第一次启动前需要先装依赖。'
  if (check.kind === 'package-manifest-missing') {
    throw new AppError(
      'VALIDATION',
      `游戏 dev server 命令 \`${command}\` 注定失败：工程根 ${cwd} 里没有 package.json。
这条命令是 game.project.json 的 dev.server.command 显式声明的，宿主照它执行。
最省事的出路是把这条声明整个删掉：不声明命令时由宿主起一份自带运行时的内置静态服务，工程只需要清单，不需要 package.json、不需要装依赖。要留着自己的工程化，就先把 package.json（含 "${check.script}" 脚本）与入口补齐再调 game:run。${installHint}`
    )
  }
  throw new AppError(
    'VALIDATION',
    `游戏 dev server 命令 \`${command}\` 注定失败：${cwd}/package.json 的 scripts 里没有 "${check.script}"。
可用脚本：${check.available.join(', ')}。
把 game.project.json 的 dev.server.command 改成其中一个、在 package.json 里补上这个脚本，或者删掉这条声明改走宿主内置静态服务。${installHint}`
  )
}

/**
 * 游戏能力真正消费的宿主端口面。
 *
 * `system` / `workspace` 刻意收窄成 `Pick`：游戏侧只用到这三格，而窄面让**壳**也能凑出
 * 一份合法宿主（见 {@link DesktopGameStageHostFactory}）——传全量 `ToolContext['workspace']`
 * 时，只有 agent 回合装配得起，于是「用户自己点启动」这件事在类型上就不可能。
 */
interface BuildDesktopGameToolContextArgs {
  readonly abortSignal: AbortSignal
  readonly approval: ToolContext['approval']
  readonly browserActionPolicy?: BrowserActionPolicyConfig
  readonly browserRuntime?: ToolBrowserRuntimeApi
  readonly sessionId: string
  readonly system: Pick<ToolContext['system'], 'canStartBackgroundCommands'>
  readonly project: Pick<ToolContext['project'], 'getRootPath' | 'runCommand'>
}

/**
 * 壳侧宿主端口工厂 —— **「人不必求 AI 就能自己开关」这句产品话的技术兑现点**。
 *
 * 能力对象此前只在 agent 回合里装配（`buildToolContext` → `buildGame`），于是舞台上任何
 * 按钮都得等模型先跑一轮；应用重启后更是整个丢失。工厂让装配根把一份**长命**端口交给
 * 本类：后台命令与浏览器运行时都是长命服务，唯一的差别是审批端口——壳没有回合，
 * 弹不出确认卡，因此拿 fail-closed 的 deny 端口（危险 dev 命令一律拒，让人回聊天里走 AI 路径）。
 *
 * **`projectRoot` 由调用方传进来，工厂不去查**（这一版修掉的 P0）：上一版工厂读
 * `workspaceRootService.getActiveRootPath(sessionId)`，那是工作区服务的**运行态** active root
 * ——而 game 会话的工程根是**声明**出来的（`ChatSession.rootPath`，随 `sendChat.workspaceRoot`
 * 进主进程、由 `runWithRootOverride` 铺进本轮执行域）。运行态只是这份声明经 renderer
 * 异步同步后的镜像，写入时机与舞台首帧读取互相竞态：净效果是「右边 AI 把工程读得清清楚楚、
 * 左边舞台说这条会话没绑目录」，而且**一旦读错就永远错**（舞台只在挂载时读一次）。
 * 现在两条路同一个产地（会话声明的根）、同一种投递方式（随请求携带）。
 */
type DesktopGameStageHostFactory = (input: {
  readonly sessionId: string
  readonly projectRoot: string
  readonly abortSignal: AbortSignal
}) => Nullable<BuildDesktopGameToolContextArgs>

/**
 * 会话作用域执行器 —— **游戏进程起停的必经之路**，装配根注入。
 *
 * 工作区命令的 cwd 解析走 `WorkspacePaths.getRootPath()` → `getExecutionRootPath()`，而后者
 * 读的是 `AsyncLocalStorage`：只有 agent 回合把整轮包在根覆盖域里。游戏的
 * dev server 却有三种发起方——agent 回合（在域内）、舞台上的启动/停止按钮、以及会话删除 /
 * 窗口关闭 / mod 停用这类生命周期回调（都不在域内）。缺这一层的后果不是「慢一点」而是
 * **spawn 之前就抛「当前没有激活的工作区」**，停止那一路更糟：终止命令抛错被吞掉，
 * dev server 活过应用退出。
 *
 * `projectRoot` 必须传：域外补的那层作用域要与 agent 回合**同根**（回合走的是
 * `runWithRootOverride(sessionId, 声明的根)`）。上一版只补会话域不补根，于是域外执行的
 * cwd 落回会话 scratch 目录——轻则 dev server 跑错目录，重则 `cwd` 越出执行根被判 PERMISSION。
 */
type DesktopGameSessionScope = <T>(sessionId: string, projectRoot: string, action: () => T) => T

/**
 * 舞台运行态就是 IPC 契约本身，不另抄一份形状。
 *
 * 抄一份的那一版每加一格（`presented` / `overlayVisible`）就要在两处同步，而 TS 只会在
 * 最后一个消费点报错——名字留着是为了主进程侧读起来是本域的词。
 */
type DesktopGameStageSnapshot = GameRuntimeState

type DesktopGameStageListener = (snapshot: DesktopGameStageSnapshot) => void

/**
 * A game runtime outlives one Agent turn, while approval and cancellation are
 * turn-scoped. Keep the owned process/page stable and refresh only the host
 * execution ports before each tool lookup.
 */
class DesktopGameHostContext {
  public constructor(
    private current: BuildDesktopGameToolContextArgs,
    /**
     * 本能力对象绑的工程根（已 realpath）。**它不随 `update()` 变**：根变了就是另一份
     * 能力对象（`resolveGameToolApi` 会重建），所以这里存值而不是每次去问端口——
     * `workspace.getRootPath()` 在 agent 装配的那份端口上要求调用发生在回合的 ALS 域里，
     * 而进程清理正是在域外发生的（会话删除 / 窗口关闭 / mod 停用）。
     */
    private readonly projectRoot: string,
    private readonly sessionScope: DesktopGameSessionScope
  ) {}

  public update(next: BuildDesktopGameToolContextArgs): void {
    this.current = next
  }

  public get(): BuildDesktopGameToolContextArgs {
    return this.current
  }

  /**
   * 跑一条工作区命令，**始终带着本会话的作用域**。
   *
   * 起停都必须经这里而不是直接摸 `workspace.runCommand`：缓存下来的宿主端口可能是某个
   * agent 回合装配的（它的 `runCommand` 假定调用发生在那一轮的 ALS 域里），而舞台按钮与
   * 生命周期回调都在域外。见 {@link DesktopGameSessionScope}。
   */
  public runCommand(
    ...args: Parameters<ToolContext['project']['runCommand']>
  ): ReturnType<ToolContext['project']['runCommand']> {
    const { sessionId, project } = this.current
    return this.sessionScope(sessionId, this.projectRoot, () => project.runCommand(...args))
  }
}

class DesktopGameManagedProcess implements GameManagedDevProcess {
  public constructor(
    private readonly commandResult: Awaited<ReturnType<ToolContext['project']['runCommand']>>,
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

    const pid = toNullable(this.commandResult.backgroundProcess?.pid)
    let startupLog = `${this.commandResult.stdout}\n${this.commandResult.stderr}`
    const readLog = async (): Promise<void> => {
      const logPath = this.commandResult.backgroundProcess?.logPath
      if (!logPath) return
      const diskLog = await readDesktopGameLogTail(logPath, MaxStartupLogChars)
      if (diskLog) startupLog = diskLog
    }

    while (Date.now() < deadline) {
      abortSignal.throwIfAborted()
      await readLog()
      const url = this.findReadyUrl(startupLog, readyText)
      if (url)
        return this.buildReadyResult(
          { kind: 'ready' },
          startedAt,
          startupLog,
          url.toString(),
          Number(url.port || (url.protocol === 'https:' ? 443 : 80))
        )
      // 进程已经不在了就不再等：`bun run dev` 在没有 package.json 的目录里 50ms 就退，而上一版
      // 会盯着一份永不再增长的日志等满 60 秒。存活探针只用 `kill(pid, 0)`（不 exec），
      // pid 复用只会让判定偏保守——误判成「还活着」最多退回等满超时，绝不会把活着的说成死了。
      // 这个 pid 是后台 shell（`<shell> -lc '<command>'`）的：它要么 exec 成命令本身、要么等着
      // 命令结束，两种形态下 pid 消失都等价于「dev server 没了」，不存在「壳退了但服务还活着」。
      if (isNotNull(pid) && processIdentityStore.resolveStatus(pid, null) === 'exited') {
        await readLog()
        return this.buildReadyResult({ kind: 'exited', exitCode: null }, startedAt, startupLog)
      }
      await waitForDelay(100, abortSignal)
    }

    return this.buildReadyResult(
      { kind: 'timeout', waitedMs: options.timeoutMs },
      startedAt,
      startupLog
    )
  }

  /**
   * 终态如实上报。
   *
   * 上一版把超时伪装成一条 `source: 'compile'` 的错误记录塞进 `compileErrors`，于是模型读到
   * 「游戏编译失败：等待游戏 dev server 就绪超时（60000ms）」——既不是编译失败，也没给出下一步。
   * 现在 `compileErrors` 只留给真的编译错误，失败原因走 `outcome`，正文由包内统一措辞。
   */
  private buildReadyResult(
    outcome: GameDevServerStartupOutcome,
    startedAt: number,
    startupLog: string,
    url: string = `http://127.0.0.1:${this.requestedPort}`,
    port: number = this.requestedPort
  ) {
    return {
      url,
      port,
      readyMs: Date.now() - startedAt,
      outcome,
      compileErrors: [],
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
      this.host.runCommand(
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
    const { abortSignal, approval, system } = this.host.get()
    if (request.permission !== 'process:exec') {
      throw new AppError('PERMISSION', '游戏运行请求缺少 process:exec 权限身份。')
    }
    if (!system.canStartBackgroundCommands()) {
      throw new AppError('PERMISSION', '当前运行模式不允许启动长期后台命令。')
    }

    // 体检在审批之前：不该为一条注定跑不起来的命令去打扰用户批准。
    await assertDevCommandRunnable(request.command, request.cwd)

    const plan = analyzeCommandExecution(request.command)
    if (plan.isDangerous) {
      await approval.awaitConfirmation(
        buildBackgroundCommandConfirmationMessage(request.command, plan, request.cwd, true),
        abortSignal,
        createManualApprovalOptions({
          approvalRisk: 'high',
          riskScope: 'game-dev-server:dangerous-command',
        })
      )
    }

    const result = await this.host.runCommand(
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

/**
 * 「页面自己报了启动失败」的标记——**不可恢复**，就绪轮询见它即止。
 *
 * 存在的理由是判别式要认「这次失败可不可恢复」：`evaluate()` 用 `AppError` 报它的每一种失败，
 * 拿 `instanceof AppError` 当终止条件会把「页面还在导航」这类**本该重试**的瞬时错误一并打死。
 */
/**
 * 「渲染进程不回话」的判别式。
 *
 * 只认 `TIMEOUT`：页面自己报的启动失败、策略拒绝、会话没建起来都是**别的**故障，
 * 对它们回收渲染进程既救不了也只会把失败时间翻倍。
 */
function isRendererUnresponsiveError(error: unknown): boolean {
  return error instanceof AppError && error.code === 'TIMEOUT'
}

class GameRuntimeBootFailure extends Error {
  constructor(public readonly reason: string) {
    super(reason)
    this.name = 'GameRuntimeBootFailure'
  }
}

class DesktopGamePageHost implements GameRuntimePageHost {
  private context: Nullable<BrowserSiteContext> = null
  /** 本会话跑过至少一次；只增不减（用于把「从未启动」与「已停止」分开）。 */
  private hasEverRun = false
  private overlayVisible = true
  /** 重载用的一次性 URL 扰动计数；只为穿过 `openPage` 的同 URL 短路，不进 `context`（见 `reloadForStage`）。 */
  private reloadNonce = 0
  /** 页面此刻投在哪块 webview 上；与舞台当前登记的目标一致才算「已接管」。 */
  private presentedWebContentsId: Nullable<number> = null
  private activeBrowserRuntime: ToolBrowserRuntimeApi | null = null
  private selectionPoll: TimerScope | null = null
  private lastSelectionId: string | null = null
  /**
   * 选中轮询是否还有一次求值在飞。
   *
   * 存在的理由是一条 brick 级缺陷（AGENT-12）：轮询按固定 400ms 无条件重投，而每一次求值
   * 都要排进**同一条**浏览器会话串行队列。页面一慢（渲染进程被玩法脚本卡住、正在导航换幕），
   * 队列的入队速率就永远高于出队速率，积压再也排不空——`game:run` 的 `presentPage` 排在
   * 后面 14 分钟不被调度，abort 也解不开，只能重启应用。
   * **无在飞守卫的定时轮询 = 把一次慢，放大成一条永久瘫痪的队列。**
   */
  private selectionPollInFlight = false

  public constructor(
    private readonly host: DesktopGameHostContext,
    private readonly browserSessionId: string,
    private readonly projectRoot: string,
    private readonly artifactRoot: string,
    /** 舞台此刻登记的投递目标（一块常驻 `<webview>` 的 webContentsId）；没挂舞台时为 null。 */
    private readonly resolveStageTarget: () => Nullable<number>,
    private readonly onStateChanged: () => void,
    private readonly onSelectionChanged: (entityId: string | null) => void
  ) {}

  /**
   * 打开游戏页面。
   *
   * ## 顺序判决：**先有容器，再有内容**（这一版修掉的死锁）
   * `BrowserRuntime` 的会话只由 `presentPage`（登记 renderer 的 webContents）建起来，
   * 而 `openPage` 只会 `waitForSession` 等它出现、5 秒后超时。上一版反过来：舞台等
   * `running` 为真才挂 `<webview>`，`running` 又要等 `openPage` 成功——互为前提，
   * 「启动」永远打不开页面。现在 `<webview>` 是常驻容器，它开机就把自己登记成投递目标，
   * 这里直接投进去。
   *
   * 拿不到目标时**当场说清楚**，不去等一次注定超时的等待：游戏页面在第一阶段只活在舞台里。
   */
  public async open(input: { readonly url: string; readonly scene: string }): Promise<void> {
    try {
      await this.openOnce(input)
    } catch (error) {
      // 渲染进程不回话（`code === 'TIMEOUT'`）是**唯一**值得回收重来的一档：玩法脚本里的死循环
      // 会把舞台那块 `<webview>` 的渲染进程同步卡死，此后连导航都提交不了。真机实测：这种状态
      // 只能靠「切走会话再切回来」让 React 把 webview 拆了重建——也就是 AGENT-12 里那句
      // 「只有重启 app 才恢复」的残余。回收渲染进程等价于替用户做了那次拆重建。
      if (!isRendererUnresponsiveError(error)) throw error
      if (!this.recycleStageRenderer()) throw error
      await this.openOnce(input)
    }
  }

  /**
   * 强制回收舞台那块 webview 的渲染进程。
   *
   * `forcefullyCrashRenderer()` 只杀进程、不销毁 `WebContents`——id 不变，下一次 `loadURL`
   * 会把渲染进程重新拉起来。**只在已经确认它不回话之后才调**：那时页面本来就已经不可用了，
   * 杀掉它不会丢任何还有意义的状态。
   */
  private recycleStageRenderer(): boolean {
    const target = this.resolveStageTarget()
    if (!isNotNull(target)) return false
    const webContents = electron.webContents.fromId(target)
    if (!webContents || webContents.isDestroyed()) return false
    webContents.forcefullyCrashRenderer()
    return true
  }

  private async openOnce(input: { readonly url: string; readonly scene: string }): Promise<void> {
    await this.enforcePolicy({
      action: 'navigate.goto',
      aliases: ['navigate', 'game.run'],
      label: 'open game runtime',
    })
    const { abortSignal, browserRuntime } = this.host.get()
    if (!browserRuntime) {
      throw new AppError('PERMISSION', '当前会话没有注入 BrowserRuntime；游戏页面默认拒绝启动。')
    }
    if (!browserRuntime.presentPage) {
      throw new AppError('UNAVAILABLE', '当前 BrowserRuntime 不支持内嵌游戏舞台。')
    }
    const target = await this.awaitStageTarget(abortSignal)
    if (!isNotNull(target)) {
      throw new AppError(
        'UNAVAILABLE',
        '游戏页面需要一块可见的游戏舞台来承载：请把这条会话切到游戏空间、等舞台出现后再启动。'
      )
    }
    // **先停轮询，再动页面**：轮询的求值与导航抢同一条会话串行队列，而一次「求值发出去、
    // 页面在求值途中导航走」在 Electron 里会留下一个**永不 settle** 的 promise——它占死队头，
    // 紧接着的 presentPage 就再也排不上号（AGENT-12 那 14 分钟就是这么来的）。
    // 页面就绪后由 `startSelectionPolling()` 重新起表。
    this.selectionPoll?.dispose()
    this.selectionPoll = null
    const url = sanitizeLocalDevUrl(input.url)
    url.searchParams.set('velarosScene', input.scene)
    await prepareDesktopGameArtifactRoot(this.projectRoot, this.artifactRoot)
    const context = {
      url: url.toString(),
      workspaceRoot: this.artifactRoot,
    }
    await browserRuntime.presentPage(this.browserSessionId, context, target, undefined, abortSignal)
    this.presentedWebContentsId = target
    // `presentPage` 刻意不按 context 反向纠偏活页面（那会与用户/模型的导航形成振荡），
    // 于是换幕与重启时页面仍停在上一幕的 URL。这里再按**刚刚构造**的 context 明确导航一次：
    // 它不是滞后快照，不属于那条振荡路径。
    await browserRuntime.openPage(this.browserSessionId, context, abortSignal)
    await browserRuntime.showPage(this.browserSessionId, context, abortSignal)
    this.activeBrowserRuntime = browserRuntime
    this.context = context
    this.hasEverRun = true
    this.overlayVisible = true
    this.onStateChanged()

    // 就绪轮询同时读**失败那一格**：`__velarosGameBootError` 是内置运行时页面在投影建立
    // 之前炸掉时留下的原文（取工程失败 / 玩法脚本装不进来 / phaser 起不来）。只盯就绪窄桥的
    // 那一版，对这几种情形一律等满 15 秒再回一句「未就绪」——错的类型、零可执行信息，
    // 与第六轮那个 60 秒静默超时是同一个病。
    const deadline = Date.now() + 15_000
    // 「页面还没就绪」与「渲染进程压根不回话」是两件事，终态措辞与自愈动作都不同：
    // 前者可能只是还在编译，后者只能靠回收渲染进程。判别式取「探针本身超时过没有」。
    let sawUnresponsiveProbe = false
    while (Date.now() < deadline) {
      try {
        const probe = await this.evaluate<{ ready: boolean; error: Nullable<string> }>(
          `({ ready: Boolean(window.__velarosGame), error: typeof window.${GameBuiltinHostBootErrorKey} === 'string' ? window.${GameBuiltinHostBootErrorKey} : null })`
        )
        if (probe.ready) {
          this.startSelectionPolling()
          return
        }
        if (isNotNull(probe.error)) {
          throw new GameRuntimeBootFailure(probe.error)
        }
      } catch (error) {
        if (isRendererUnresponsiveError(error)) sawUnresponsiveProbe = true
        // **只有「页面自己报了启动失败」才终止**。此前这里写的是 `error instanceof AppError`——
        // 而 `evaluate()` 用 AppError 报它的**每一种**失败（页面还在导航、会话还没建起来、
        // `BrowserSessionManager.waitForSession` 超时…），于是一整类**本该重试**的瞬时错误
        // 会当场打死 game:run，而紧挨着的注释还写着「会在下个间隔重试」。
        // 判别式要认的是「这次失败可不可恢复」，不是「它是不是 AppError」。
        if (error instanceof GameRuntimeBootFailure) {
          throw new AppError('PLATFORM', `游戏页面启动失败：${error.reason}`)
        }
        // arch-guard:silent-catch-ok 页面仍可能在编译或导航；就绪轮询会在下个间隔重试。
      }
      await waitForDelay(100, abortSignal)
    }
    if (sawUnresponsiveProbe) {
      throw new AppError(
        'TIMEOUT',
        '游戏页面已打开，但渲染进程在 15 秒内一次都没有回话——多半是玩法脚本里有死循环把它同步卡死了。'
      )
    }
    throw new AppError('PLATFORM', '游戏页面已打开，但 window.__velarosGame 未在 15 秒内就绪。')
  }

  /**
   * 舞台的「重新加载页面」——**走 {@link open} 那条路，不让 renderer 自己打 `webview.reload()`**。
   *
   * 上一版按钮直接 `webview.reload()`：页面侧 `overlayVisible` 是字段初值，每次加载复位成
   * true，而主进程这份镜像不知道页面重载过，于是重载之后调试抽屉里的叠加层开关与画面相反，
   * 人要来回拨两次才对得上。页面状态的权威在主进程这一侧，重载就必须经它——`open()` 本来
   * 就把「投递目标 → 导航 → 就绪等待 → 复位叠加层 → 播报」整条做完，重载与它是同一件事，
   * 差别只是 dev server 不动。
   */
  public async reloadForStage(): Promise<void> {
    const context = this.context
    if (!context) throw new AppError('UNAVAILABLE', '游戏尚未运行。')
    const url = new URL(context.url)
    // **导航必须真的发生**：`openPage` 对「目标 URL == 当前 URL」一律短路不导航（那是它给
    // 正常导航防抖用的）。上一版直接把 context.url 原样回灌走 `open()`，于是页面纹丝不动，
    // 而 `open()` 照旧把 `overlayVisible` 镜像复位成 true —— 净效果是按钮丢了唯一的功能，
    // 叠加层开关反而比修之前更错（镜像说开、画面还是关）。
    //
    // 这两件事是**同一个 bug**：只要重载真的发生，页面侧 `GameSceneProjection.overlayVisible`
    // 的字段初值就会复位成 true，`open()` 那句镜像赋值随之变成如实陈述。
    //
    // 换一个每次都不同的 URL 来穿过短路，并在导航后把它擦掉：`velarosReload` 只在飞行中存在，
    // 不进 `this.context`（否则地址栏与截图文件名里会长出一格噪声，且下一次换幕的 URL 比较也会被它污染）。
    const scene = url.searchParams.get('velarosScene') ?? ''
    url.searchParams.set('velarosReload', String(this.reloadNonce++))
    await this.open({ url: url.toString(), scene })

    // 把 nonce 从权威 context 里摘掉：`open()` 存的是带 nonce 的那份，而后续的换幕/重启
    // 都拿 `context.url` 当基准比较，留着它会让「同一幕」看起来永远是新地址。
    const settled = this.context
    if (settled) {
      const cleaned = new URL(settled.url)
      cleaned.searchParams.delete('velarosReload')
      this.context = { ...settled, url: cleaned.toString() }
    }
  }

  /**
   * 等舞台把容器交过来，最多 {@link StageTargetWaitMs}。
   *
   * 工具调用可能早于 renderer 挂完 webview（`getWebContentsId()` 要等 `did-attach`），这是
   * 跨进程的正常时序而不是故障——`BrowserSessionManager.waitForSession` 存在的理由一模一样。
   * 有界等待把一次竞态换成一次短等；等不到才回那句「需要一块可见的舞台」。
   */
  private async awaitStageTarget(abortSignal: AbortSignal): Promise<Nullable<number>> {
    const deadline = Date.now() + StageTargetWaitMs
    for (;;) {
      const target = this.resolveStageTarget()
      if (isNotNull(target) || Date.now() >= deadline) return target
      await waitForDelay(50, abortSignal)
    }
  }

  public async close(): Promise<void> {
    const browserRuntime = this.activeBrowserRuntime ?? this.host.get().browserRuntime
    this.context = null
    this.selectionPoll?.dispose()
    this.selectionPoll = null
    this.lastSelectionId = null
    this.activeBrowserRuntime = null
    this.presentedWebContentsId = null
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
      presented:
        running &&
        isNotNull(this.presentedWebContentsId) &&
        this.presentedWebContentsId === this.resolveStageTarget(),
      overlayVisible: this.overlayVisible,
    }
  }

  /**
   * 舞台把它那块常驻 `<webview>` 交过来。
   *
   * 页面还没开时只登记不投递（目标由 {@link open} 取用）；页面在跑时立刻重投——会话切走再
   * 切回来会换一块新的 webview，这条路径就是把跑着的游戏搬回可见处的那一步。
   */
  public async present(webContentsId: number): Promise<void> {
    if (!this.context) return
    const runtime = this.requireBrowserRuntime()
    if (!runtime.presentPage) {
      throw new AppError('UNAVAILABLE', '当前 BrowserRuntime 不支持内嵌游戏舞台。')
    }
    await runtime.presentPage(this.browserSessionId, this.context, webContentsId, undefined)
    this.presentedWebContentsId = webContentsId
    this.onStateChanged()
  }

  public async detach(): Promise<void> {
    if (!this.context) return
    this.presentedWebContentsId = null
    this.onStateChanged()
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
      // `game:screenshot overlay:false` 会真的改页面状态；不播这一下，抽屉里的开关就会
      // 显示成与页面相反的样子，人要来回拨两次才对得上。
      this.onStateChanged()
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
    assertStructuredGamePageResult(result, 'select', 'query')
    return result as Awaited<ReturnType<GameRuntimePageHost['query']>>
  }

  /**
   * 舞台调试抽屉的**只读**通道。
   *
   * 刻意不走 `capability.toolApi.runtime.query()`：那条路会经 observer 把结果喂进
   * turn-context，于是人开着抽屉看帧率，模型的下一轮上下文里就会堆满 UI 轮询产物。
   * 也不吃 agent 的取消信号（`abortSignal` 传 null）——抽屉不属于任何一个回合，
   * 上一轮被取消不该让界面从此读不出数（`pollSelection` 早就是这么做的）。
   */
  public async readForStage(
    request: Parameters<GameRuntimePageHost['query']>[0]
  ): Promise<Awaited<ReturnType<GameRuntimePageHost['query']>>> {
    const result = await this.evaluate<unknown>(
      `window.__velarosGame?.query(${JSON.stringify(request)})`,
      null
    )
    assertStructuredGamePageResult(result, 'select', 'query')
    return result as Awaited<ReturnType<GameRuntimePageHost['query']>>
  }

  /** 舞台的 debug overlay 开关；与 `game:screenshot` 的 overlay 参数共用同一份页面状态。 */
  public async setOverlayVisibleForStage(visible: boolean): Promise<void> {
    await this.evaluate(`window.__velarosGame?.setOverlayVisible(${JSON.stringify(visible)})`, null)
    this.overlayVisible = visible
    this.onStateChanged()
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
    assertStructuredGamePageResult(result, 'appliedSteps', 'input')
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
    // 上一拍还没回来就跳过这一拍：轮询是「看一眼」，不是「攒一队」。
    if (this.selectionPollInFlight) return
    this.selectionPollInFlight = true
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
    } finally {
      this.selectionPollInFlight = false
    }
  }

  private requireContext(): BrowserSiteContext {
    if (this.context) return this.context
    throw new AppError('VALIDATION', '游戏页面尚未打开；请先调用 game:run。')
  }

  private requireBrowserRuntime(): ToolBrowserRuntimeApi {
    const browserRuntime = this.activeBrowserRuntime ?? this.host.get().browserRuntime
    if (browserRuntime) return browserRuntime
    throw new AppError('PERMISSION', '当前会话没有注入 BrowserRuntime；游戏页面操作默认拒绝。')
  }

  private async enforcePolicy(request: BrowserActionPolicyRequest): Promise<void> {
    const { browserActionPolicy } = this.host.get()
    const decision = checkBrowserActionPolicy(browserActionPolicy, request)
    if (decision.kind === 'allow') return
    throw new AppError('PERMISSION', decision.reason ?? '浏览器动作被策略拒绝。')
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
   * 于是 game:run 永远不可用。档位变化即整条重建。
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
 * 模型接着用 `game:scene_edit` 把 `game.project.json` 建出来——**同一个 run 里** `game:run` 拿到的
 * 仍然是那份不可用 runtime，于是「建完工程还是跑不起来」，只能等用户再发一条消息。
 * 指挥官验收清单第 1 项（建工程 → 写场景 → game:run → 舞台出画面）在单次 run 内因此必然走不通。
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
function createLateBoundGameToolApi(
  resolve: () => ToolGameApi,
  /** 运行端口的统一护栏：承载超时的措辞与连续失败熔断都从这里过（见 {@link DesktopGameToolContext.createRuntimeGuard}）。 */
  guard: <T>(operation: string, action: () => Promise<T>) => Promise<T>
): ToolGameApi {
  const api: ToolGameApi = {
    isProjectAvailable: () => resolve().isProjectAvailable(),
    editor: {
      isAvailable: () => resolve().editor.isAvailable(),
      edit: (request) => resolve().editor.edit(request),
    },
    runtime: {
      isAvailable: () => resolve().runtime.isAvailable(),
      isRunning: () => resolve().runtime.isRunning(),
      run: (request) => guard('game:run', () => resolve().runtime.run(request)),
      stop: (force) => guard('game:stop', () => resolve().runtime.stop(force)),
      screenshot: (request) => guard('game:screenshot', () => resolve().runtime.screenshot(request)),
      query: (request) => guard('game:query_state', () => resolve().runtime.query(request)),
      input: (steps, options) => guard('game:input', () => resolve().runtime.input(steps, options)),
    },
  }
  return Object.freeze(api)
}

export class DesktopGameToolContext {
  private readonly capabilities = new Map<string, CachedGameCapability>()
  /**
   * 「页面承载没就绪」的**连续**失败计数，按会话分格。
   *
   * 挂在装配层单例上而不是每轮的工具面上：`buildGame` 每轮重建，账本跟着新建就退化成
   * 「每轮都当第一次」，熔断永远不会触发。见 {@link translatePageHostTimeout}。
   */
  private readonly pageHostTimeoutCounts = new Map<string, number>()
  private readonly unavailable = createGameCapability()
  private readonly stageListeners = new Set<DesktopGameStageListener>()
  private nextCapabilityGeneration = 0
  private isActive: () => boolean = () => true
  private turnContext: GameTurnContextCoordinator | null = null
  private stageHostFactory: Nullable<DesktopGameStageHostFactory> = null
  /** 未配置时退化成直通：装配根总会配上，这里只是让单元装配不至于炸。 */
  private sessionScope: DesktopGameSessionScope = (_sessionId, _projectRoot, action) => action()
  /** 每条会话当前那块常驻舞台 `<webview>`；页面开在它上面。 */
  private readonly stagePresentations = new Map<string, number>()
  /** 壳发起的操作各自的取消域：它们不属于任何一个 agent 回合，只在会话销毁时被切断。 */
  private readonly stageAborts = new Map<string, AbortController>()

  public setActivationResolver(resolve: () => boolean): void {
    this.isActive = resolve
  }

  /**
   * 装配根注入游戏能力要用的**长命宿主接线**。
   *
   * 两格一起给是因为它们是同一件事的两面：壳侧端口让「用户自己点启动」在类型上成立
   * （见 {@link DesktopGameStageHostFactory}），会话作用域让这些命令真的解析得出工作区根
   * （见 {@link DesktopGameSessionScope}）。少任何一格，舞台上的起停都会在 spawn 前就死。
   */
  public configureHost(input: {
    readonly stageHostFactory: DesktopGameStageHostFactory
    readonly sessionScope: DesktopGameSessionScope
  }): void {
    this.stageHostFactory = input.stageHostFactory
    this.sessionScope = input.sessionScope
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
    return createLateBoundGameToolApi(
      () => {
        // run 内唯一需要复检的档位跃迁：自举 → 就绪。已就绪档不重复读盘。
        if (this.hasBootstrapBeenSuperseded(args.sessionId)) {
          resolved = this.resolveGameToolApi(args)
        }
        return resolved
      },
      this.createRuntimeGuard(args.sessionId)
    )
  }

  /**
   * 运行端口护栏：把「承载起不来」翻译成可执行指引，并对**连续**失败熔断。
   *
   * 与 `BrowserTools` 的视图未接入熔断同形，理由也同一条真实事故：一个可重试的措辞 +
   * 一个无状态的失败 = 模型反复重试直到放弃工具、改用公开知识编一份交付。
   * 包内已经如实说清「等不到承载」这件事实，但**补救办法只有壳知道**，所以翻译落在这里。
   *
   * 计数在任何一次成功后清零——「连续」才是死循环的特征，累计次数不是。
   */
  private createRuntimeGuard(
    sessionId: string
  ): <T>(operation: string, action: () => Promise<T>) => Promise<T> {
    return async <T>(operation: string, action: () => Promise<T>): Promise<T> => {
      try {
        const result = await action()
        this.pageHostTimeoutCounts.delete(sessionId)
        return result
      } catch (error) {
        throw this.translatePageHostTimeout(sessionId, operation, error)
      }
    }
  }

  private translatePageHostTimeout(
    sessionId: string,
    operation: string,
    error: unknown
  ): unknown {
    if (!isGamePageHostTimeout(error)) {
      // 任何一次非超时的返回都说明承载链路重新走通了，连续计数清零。
      this.pageHostTimeoutCounts.delete(sessionId)
      return error
    }

    const failures = (this.pageHostTimeoutCounts.get(sessionId) ?? 0) + 1
    this.pageHostTimeoutCounts.set(sessionId, failures)
    if (failures === 1) return error

    return new AppError(
      'TIMEOUT',
      `游戏页面承载连续 ${failures} 次没有就绪（最近一次：${operation}），判定为终态失败。` +
        '立即停止重试任何 game:* 运行类工具——重试不会让承载出现。' +
        '请如实告诉用户：这条会话的游戏舞台没有挂载，或者渲染进程被玩法脚本卡住了；' +
        '需要在应用里打开这条会话的游戏空间界面确认舞台出现，' +
        '或者检查最近改过的玩法脚本里有没有会卡死渲染进程的死循环，然后再试。' +
        '禁止凭猜测描述画面内容来充当结果：没跑起来就是没跑起来。',
      error
    )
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
    const requestedProjectRoot = args.project.getRootPath()?.trim()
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

    const host = new DesktopGameHostContext(args, projectRoot, this.sessionScope)
    let capability: GameCapability
    let pageHost: DesktopGamePageHost | undefined
    if (!runtimeEnabled || !isPresent(projectText)) {
      // 自举档（工程清单还不存在）与「无浏览器运行时」共用这条装配：语义编辑器可用、运行端口
      // 缺省 fail-closed。`isProjectAvailable` 按档如实回答——自举档回 false，于是 game:run 一族
      // 在发现层带「缺工程」原因出现（不再隐身），而唯一的出路 game:scene_edit 照常可调。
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
          () => toNullable(this.stagePresentations.get(args.sessionId)),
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
          // 「工程只出清单」那条缺省路径的两样东西：运行时字节（构建期内联，见
          // `dev/electron-vite/gameRuntimePageAsset.ts`）与受限文件读取端口。
          builtinRuntime: {
            pageScript: GameBrowserPageScript,
            files: { readFile: createDesktopGameFileReader(projectRoot) },
          },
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
        presented: false,
        overlayVisible: true,
      }
    )
  }

  /**
   * 舞台登记它那块常驻 `<webview>`。
   *
   * **这不是「附着到正在跑的页面」，而是「交出容器」**——所以页面没在跑时它照样成立，
   * 也必须成立：`game:run` 要拿这块 webview 才建得起 BrowserRuntime 会话（见
   * {@link DesktopGamePageHost.open}）。上一版在这里要求 pageHost 已存在，于是
   * 「先有页面才登记容器、先有容器才开得出页面」互为前提，启动键点了永远没反应。
   */
  public async attachStage(sessionId: string, webContentsId: number): Promise<void> {
    if (!this.isActive()) {
      throw new AppError('PERMISSION', '游戏 mod 未启用，不能挂载游戏舞台。')
    }
    this.stagePresentations.set(sessionId, webContentsId)
    await this.capabilities.get(sessionId)?.pageHost?.present(webContentsId)
  }

  public async detachStage(sessionId: string): Promise<void> {
    this.stagePresentations.delete(sessionId)
    await this.capabilities.get(sessionId)?.pageHost?.detach()
  }

  public subscribeStage(listener: DesktopGameStageListener): () => void {
    this.stageListeners.add(listener)
    return () => this.stageListeners.delete(listener)
  }

  /**
   * 舞台快照：运行态 + 工程摘要 + **逐条**开跑体检。
   *
   * 只回事实，不回文案（措辞归 renderer 的 i18n 表）。`readiness` 不合成 `canRun` 布尔：
   * 舞台要把「缺哪一环」摊开给人看，合成一个总分就把「为什么不能跑」又变回黑盒了。
   */
  public async readStageSnapshot(
    sessionId: string,
    declaredProjectRoot: Nullable<string>
  ): Promise<GameStageSnapshot> {
    const runtime = this.getStageSnapshot(sessionId)
    const hostArgs = this.buildStageHostArgs(sessionId, declaredProjectRoot)
    const projectRoot = toNullable(declaredProjectRoot?.trim())
    const hasRuntimeHost = this.isActive() && isNotNull(toNullable(hostArgs?.browserRuntime))
    if (!projectRoot)
      return {
        runtime,
        projectRoot: null,
        overview: null,
        readiness: {
          projectManifest: 'missing',
          hasEntryScene: false,
          devCommand: null,
          hasNodeModules: null,
          hasRuntimeHost,
        },
      }

    const read = await readDesktopGameProjectOverview(projectRoot)
    const probe = await probeDesktopGameDevCommand(projectRoot)
    const overview = read.manifest === 'ready' ? read.overview : null
    return {
      runtime,
      projectRoot,
      overview: isNotNull(overview) ? toStageProjectOverview(overview) : null,
      readiness: {
        projectManifest: read.manifest,
        // 这里必须是 isPresent 不是 isNotNull：摘要缺席时 `overview?.entrySceneId` 是 undefined，
        // 而 isNotNull(undefined) 为真——那会让「连工程都没有」的会话报告「入口场景已声明」。
        hasEntryScene: isPresent(overview?.entrySceneId),
        // 与开跑门 `assertDevCommandRunnable` 同一个函数、同一份判词（见其注释）。
        devCommand: isNotNull(overview)
          ? resolveGameDevCommandCheck(overview.devCommand, probe)
          : null,
        // 内置服务那条路不吃 node_modules：这一行整格缺席（null），界面不渲染它。
        // 留一行永远黄的「还没装依赖」是在说一件与这次启动无关的事。
        hasNodeModules: isPresent(overview?.devCommand) ? probe.hasNodeModules : null,
        hasRuntimeHost,
      },
    }
  }

  /** 舞台的「启动 / 重启 / 换幕」；三个按钮同一条真路径，差别只在 `restart` 与 `sceneId`。 */
  public async runFromStage(
    sessionId: string,
    projectRoot: Nullable<string>,
    request: { readonly sceneId?: string; readonly restart?: boolean }
  ): Promise<void> {
    await this.resolveStageToolApi(sessionId, projectRoot).runtime.run({
      scene: toOptional(request.sceneId),
      restart: toOptional(request.restart),
    })
  }

  public async stopFromStage(
    sessionId: string,
    projectRoot: Nullable<string>,
    force: boolean
  ): Promise<void> {
    await this.resolveStageToolApi(sessionId, projectRoot).runtime.stop(force)
  }

  /** 舞台的「重新加载页面」：只重开页面，dev server 不动（见 `reloadForStage`）。 */
  public async reloadPageFromStage(
    sessionId: string,
    projectRoot: Nullable<string>
  ): Promise<void> {
    // 先把宿主端口换成壳的那一份（与起停同一条纪律），再让页面自己重开。
    this.resolveStageToolApi(sessionId, projectRoot)
    await this.requireStagePageHost(sessionId).reloadForStage()
  }

  /** 舞台截图落在与 `game:screenshot` 完全相同的产物目录，这样人拍的图 AI 直接能读。 */
  public async screenshotFromStage(
    sessionId: string,
    projectRoot: Nullable<string>
  ): Promise<GameStageScreenshotResult> {
    const result = await this.resolveStageToolApi(sessionId, projectRoot).runtime.screenshot({
      label: 'stage',
    })
    return { path: result.path, width: result.width, height: result.height }
  }

  public async setStageOverlayVisible(sessionId: string, visible: boolean): Promise<void> {
    await this.requireStagePageHost(sessionId).setOverlayVisibleForStage(visible)
  }

  /**
   * 调试抽屉的一次性合读：结构 / 报错 / 性能三格一趟取回。
   *
   * 三格各自独立降级——某一格运行时答不上来就留 null / 空表，由界面整格不渲染；
   * 绝不用 0 或占位数字冒充「未知」。
   */
  public async readStageDebugSnapshot(sessionId: string): Promise<GameStageDebugSnapshot> {
    const pageHost = this.requireStagePageHost(sessionId)
    const [scene, entities, errors, perf] = await Promise.all([
      pageHost.readForStage({ select: 'scene' }).catch(() => null),
      pageHost.readForStage({ select: 'entities', limit: StageDebugEntityLimit }).catch(() => null),
      pageHost.readForStage({ select: 'errors', limit: StageDebugErrorLimit }).catch(() => null),
      pageHost.readForStage({ select: 'perf' }).catch(() => null),
    ])
    return {
      sceneId: scene?.select === 'scene' ? scene.scene : null,
      sceneEntityCount: scene?.select === 'scene' ? scene.entityCount : null,
      elapsedMs: scene?.select === 'scene' ? Math.round(scene.elapsedMs) : null,
      entities:
        entities?.select === 'entities'
          ? entities.entities.map((entity) => ({
              id: entity.id,
              from: toNullable(entity.from),
              tags: [...entity.tags],
              componentNames: Object.keys(entity.components).sort(),
            }))
          : [],
      entityTotal: entities?.select === 'entities' ? entities.total : 0,
      errors:
        errors?.select === 'errors'
          ? errors.errors.map((error) => ({
              signature: error.signature,
              message: error.message,
              source: error.source,
              file: toNullable(error.file),
              line: toNullable(error.line),
              count: error.count,
              lastAt: error.lastAt,
            }))
          : [],
      errorTotal: errors?.select === 'errors' ? errors.total : 0,
      perf:
        perf?.select === 'perf'
          ? {
              fpsAverage: perf.fps.average,
              fpsMinimum: perf.fps.minimum,
              frameMsP50: perf.frameMs.p50,
              frameMsP95: perf.frameMs.p95,
              entityCount: perf.entityCount,
            }
          : null,
    }
  }

  /**
   * 舞台操作要用的能力端口。
   *
   * ## 判决（这一版推翻了上一版的「活着的 agent 宿主端口不抢」）
   * 上一版：缓存里有一份非自举、信号未取消的能力对象就直接复用。而一轮**正常结束**的回合
   * 信号并不会被取消（要等下一条消息才 supersede），于是「跑过一次 AI」之后——也就是常态——
   * 舞台上的每一次起停都跑在**那一轮的宿主端口**上，壳刻意构造的 fail-closed 审批口
   * （`defaultDenyApprovalPort`）从此不生效：危险 dev 命令（`rm -rf` / `sudo` / `chmod -R` 一类）
   * 绕过壳侧的拒绝。审批端口是安全门，安全门的缺省必须是拒绝（code-standard §2.2），
   * 一个「常态下不生效」的安全门比没有更坏。
   *
   * 现在：壳发起的动作**一律跑在壳的端口上**。复用仍然发生，但复用的是**运行态**
   * （已经在跑的 dev server 与页面会话）而不是端口——`resolveGameToolApi` 命中缓存时会
   * `host.update(args)` 把端口换成本次调用的这一份，进程与页面原封不动。
   *
   * 代价（明写，不藏）：一轮 agent 还在飞时用户按了舞台按钮，那一轮后续读到的会是壳的
   * 信号与审批口。两者同属一条会话、同一个用户，这个降级远轻于「安全门常态失效」。
   *
   * **自举档也走同一条**：模型刚在这一轮里把 `game.project.json` 建出来时，缓存里躺着的是
   * 没有运行端口的自举档；重新解析会把它换成就绪档，人点「启动」才不会得到「游戏工程不可用」。
   */
  private resolveStageToolApi(sessionId: string, projectRoot: Nullable<string>): ToolGameApi {
    const args = this.buildStageHostArgs(sessionId, projectRoot)
    if (!args) {
      throw new AppError('UNAVAILABLE', '当前会话没有游戏工程根，舞台无法接管运行态。')
    }
    return this.resolveGameToolApi(args)
  }

  /** 只读通道要的页面端口：**绝不触发装配**（重建会把正在跑的页面拆掉）。 */
  private requireStagePageHost(sessionId: string): DesktopGamePageHost {
    const pageHost = this.capabilities.get(sessionId)?.pageHost
    if (!pageHost) throw new AppError('UNAVAILABLE', '游戏尚未运行。')
    return pageHost
  }

  /**
   * 壳侧宿主端口，按**调用方声明的工程根**装配。
   *
   * 根为空 = 这条会话真的还没绑目录（不是「查不到」），此时没有游戏宿主可谈——
   * 见 {@link DesktopGameStageHostFactory} 的判决注释。
   */
  private buildStageHostArgs(
    sessionId: string,
    projectRoot: Nullable<string>
  ): Nullable<BuildDesktopGameToolContextArgs> {
    const declaredRoot = projectRoot?.trim()
    if (!declaredRoot) return null
    return toNullable(
      this.stageHostFactory?.({
        sessionId,
        projectRoot: declaredRoot,
        abortSignal: this.stageAbortSignal(sessionId),
      })
    )
  }

  private stageAbortSignal(sessionId: string): AbortSignal {
    const existing = this.stageAborts.get(sessionId)
    if (existing && !existing.signal.aborted) return existing.signal
    const controller = new AbortController()
    this.stageAborts.set(sessionId, controller)
    return controller.signal
  }

  /**
   * 释放一条游戏会话拥有的全部宿主状态。
   *
   * 会话删除 / mod 停用发生在 renderer 仍存活时，需要发布一份最终 idle 快照；窗口关闭、
   * 应用退出则已经没有合法接收者，继续广播不仅没有产品价值，还会与 WebFrameMain 拆卸竞态。
   * 因此通知语义由生命周期调用方显式决定，资源释放本身始终完整执行。
   */
  public async disposeSession(
    sessionId: string,
    options: { readonly notifyStageListeners?: boolean } = {}
  ): Promise<void> {
    const cached = this.capabilities.get(sessionId)
    this.capabilities.delete(sessionId)
    this.stagePresentations.delete(sessionId)
    this.stageAborts.get(sessionId)?.abort()
    this.stageAborts.delete(sessionId)
    this.turnContext?.clearSession(sessionId)
    if (cached) await cached.capability.toolApi.runtime.stop(true).catch(() => undefined)
    if (options.notifyStageListeners !== false) this.emitStageSnapshot(sessionId)
  }

  public async disposeAll(
    options: { readonly notifyStageListeners?: boolean } = {}
  ): Promise<void> {
    // 舞台可能先于 Agent 能力挂载，壳侧操作也可能只创建 abort 域；只遍历 capabilities 会
    // 把这些半装配会话留在进程里。批量释放必须覆盖本 owner 持有的全部会话索引。
    const sessionIds = new Set([
      ...this.capabilities.keys(),
      ...this.stagePresentations.keys(),
      ...this.stageAborts.keys(),
    ])
    await Promise.all(
      [...sessionIds].map((sessionId) => this.disposeSession(sessionId, options))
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
