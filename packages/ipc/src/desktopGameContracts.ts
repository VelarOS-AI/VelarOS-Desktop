/**
 * 游戏舞台的**渲染层契约**。
 *
 * 一条纪律贯穿全文件：**main 侧只送事实，不送成品文案**。舞台上的每一句话（缺什么、
 * 为什么跑不起来、下一步做什么）都由 renderer 按 i18n 键渲染；main 送过来的是布尔、
 * 计数与 id。这条踩过四轮——单语文案一旦从 main 流出来，英文界面就永远修不好。
 */

/**
 * 游戏舞台的三态，**不是两态**。
 *
 * `idle` = 本会话从未启动过；`running` = 正在跑；`stopped` = 跑过又停了。
 * 真机截图抓到的错就是把它当两态：从未启动过的会话上，徽标写「已停止」——用户看到的是
 * 「跑挂了」，实际是「还没开始」。`running` 布尔保留是因为附着判定只关心「此刻有没有页面」，
 * 与「跑过没有」是两件事。
 */
export type GameRuntimeStatus = 'idle' | 'running' | 'stopped'

export interface GameRuntimeState {
  sessionId: string
  status: GameRuntimeStatus
  running: boolean
  url: Nullable<string>
  /**
   * 运行中的页面**已经投进舞台当前那块 webview**。
   *
   * 它与 `running` 是两件事：会话切走再切回来时 webview 是新的，页面还在跑但尚未投进来——
   * 那一小段就是舞台上「正在接管游戏页面…」的唯一合法出处。没有这一格时，接管中只能靠
   * 「running 且没有 url」去猜，而这两格同源，条件恒假、进度条永远不出现。
   */
  presented: boolean
  /** 页面里 debug 叠加层此刻的真值；调试抽屉的开关读它，而不是各存一份本地状态。 */
  overlayVisible: boolean
}

export interface GameRuntimeSessionRequest {
  sessionId: string
}

/**
 * 需要「这条会话绑的工程根」的舞台请求 —— **声明随请求走，不去查运行态**。
 *
 * `game_*` 工具那条路的工程根从来不是查出来的：它是**声明**的，随 `sendChat` 的
 * `workspaceRoot`（= `ChatSession.rootPath`）一路进主进程，由 `runWithRootOverride`
 * 铺进本轮的执行域，工具再从执行根读回来。舞台此前改查工作区服务的**运行态 active root**
 * ——那是同一份声明经 renderer 异步同步后的镜像，写入时机与舞台首帧读取互相竞态，
 * 于是出现「右边 AI 把工程读得清清楚楚、左边舞台说没绑目录」。
 *
 * 所以舞台也走声明：同一个产地（`ChatSession.rootPath`）、同一种投递方式（随请求携带）。
 * 缺席即 null——那是「这条会话真的还没绑目录」，不是「查不到」。
 */
export interface GameStageProjectRequest extends GameRuntimeSessionRequest {
  readonly projectRoot: Nullable<string>
}

export interface GameRuntimePagePresentationRequest extends GameRuntimeSessionRequest {
  webContentsId: number
}

export interface GameRuntimeStateChangedEvent {
  state: GameRuntimeState
}

/** 工程声明的一幕场景。`title` 缺席就是清单真的没写，renderer 回落显示 id。 */
export interface GameStageSceneOverview {
  readonly id: string
  readonly path: string
  readonly title: Nullable<string>
  /** 清单里直接写着的实体条数（不做继承解析——解析后的数只有运行时算得准）。 */
  readonly entityCount: number
}

/** 工程摘要：全部字段来自磁盘上的清单，没有一个是宿主编出来的缺省值。 */
export interface GameStageProjectOverview {
  readonly name: string
  readonly canvasWidth: number
  readonly canvasHeight: number
  readonly pixelArt: boolean
  readonly entrySceneId: Nullable<string>
  readonly scenes: readonly GameStageSceneOverview[]
  /** 工程声明了、但清单读不出来的场景路径（缺席 / 坏 JSON / 不合 schema）。 */
  readonly unreadableScenePaths: readonly string[]
  readonly prefabCount: number
  /** 工程**声明**的启动命令；null = 走宿主内置静态服务（缺省）。 */
  readonly devCommand: Nullable<string>
  /** 声明的端口；内置服务用内核分配的临时端口，开跑前没有这个数字，故为 null。 */
  readonly devPort: Nullable<number>
}

/**
 * dev server 命令的体检判词 —— **与主进程开跑前那道门是同一个函数的同一份返回值**。
 *
 * 上一版这里是三个散装布尔（`hasPackageManifest` / `devScriptName` / `hasDevScript`），
 * 于是舞台自己又判了一次「缺 package.json 就不能跑」，比真正的运行门更严：工程写
 * `python3 -m http.server` 时舞台把启动键永久藏起来，而同一条命令走 `game_run` 照常 spawn。
 * 判词收成一个闭集，就再也分叉不了——放行档与拦截档由 main 一处判定，界面只负责措辞。
 */
export type GameStageDevCommandCheck =
  /**
   * 工程没声明 `dev.server.command` → 走宿主内置静态服务（2026-08-01 起的**缺省**）。
   *
   * 这一档是本轮新增的第一格，也是最常见的那一格：工程只出清单、不带 `package.json`，
   * 宿主自己起一份自带运行时的 loopback 静态服务。它永远放行——没有命令可跑，就没有
   * 「命令跑不起来」这回事。
   */
  | { readonly kind: 'builtin-host' }
  /** 不是「包管理器 run 脚本」形态，没有脚本可查：放行。 */
  | { readonly kind: 'not-package-script' }
  /** package.json 在，但脚本表读不出来（坏 JSON / 没有 scripts）：放行，只提醒。 */
  | { readonly kind: 'scripts-unknown'; readonly script: string }
  | { readonly kind: 'script-present'; readonly script: string }
  /** 命令要跑包脚本，工程根却没有 package.json：注定失败，拦。 */
  | { readonly kind: 'package-manifest-missing'; readonly script: string }
  /** 脚本表里没有这个脚本：注定失败，拦（顺带把现有脚本名报给人看）。 */
  | {
      readonly kind: 'script-missing'
      readonly script: string
      readonly available: readonly string[]
    }

/**
 * 工程清单的三态 —— **「没有」与「坏了」不是同一件事**。
 *
 * 上一版这里是一个布尔：`summarizeGameProject` 回 null 就判「没有工程」。于是
 * `game.project.json` 少一个逗号 / 不合 schema 时，舞台会说「这个目录里还没有游戏工程，
 * 让 AI 建一份吧」——事实是错的，给出的下一步也做不成（建的时候会撞上已存在的文件），
 * 而启动键同时被藏起来且不说原因。三态之后，界面能如实说「清单在，但读不出来」。
 */
export type GameStageProjectManifestState =
  /** 工程根里没有 `game.project.json`。下一步是建一份。 */
  | 'missing'
  /** 清单文件在，但读不出摘要（坏 JSON / 不合 schema / 越限 / 路径不可信）。下一步是修它。 */
  | 'unreadable'
  | 'ready'

/**
 * 「这个工程此刻能不能被启动」的机械体检。
 *
 * 每一格都是一条可验证的磁盘/运行态事实，**没有综合评分**：舞台把它们逐条摊给人看，
 * 人自己就知道缺哪一环。合成一个 `canRun: boolean` 会让「为什么不能跑」重新变成黑盒。
 */
export interface GameStageReadiness {
  readonly projectManifest: GameStageProjectManifestState
  readonly hasEntryScene: boolean
  /** 工程摘要读不出来（连启动命令都不知道）时为 null，此时没有这一行可渲染。 */
  readonly devCommand: Nullable<GameStageDevCommandCheck>
  /**
   * 工程根有没有 `node_modules`；**走内置静态服务时为 null**（整行不渲染）。
   *
   * 缺省换成内置服务之后，绝大多数工程根本不该有 `node_modules`——留一行永远黄的
   * 「还没装依赖」是在说一件与这次启动无关的事，而「缺席就整格不渲染」是本舞台已经
   * 定过的诚实标准（调试抽屉那几格同理）。只有工程自己声明了包管理器脚本时它才有意义。
   */
  readonly hasNodeModules: Nullable<boolean>
  /**
   * 宿主此刻能不能给这条会话装配出游戏运行端口。
   *
   * 它**不是**磁盘事实，而是宿主侧的三个条件同时成立：game mod 已启用、会话声明了工程根、
   * 浏览器运行时已注入。舞台必须如实区分「工程缺东西」与「宿主给不了运行端口」——
   * 后者不是改工程能修的。
   */
  readonly hasRuntimeHost: boolean
}

export interface GameStageSnapshot {
  readonly runtime: GameRuntimeState
  /** 会话声明的工程根；这条会话还没绑目录时为 null（此时整个舞台无从谈起）。 */
  readonly projectRoot: Nullable<string>
  /** 工程摘要；`readiness.projectManifest !== 'ready'` 时为 null（缺席原因看那一格）。 */
  readonly overview: Nullable<GameStageProjectOverview>
  readonly readiness: GameStageReadiness
}

export interface GameStageRunRequest extends GameStageProjectRequest {
  /** 目标场景 id；省略即工程入口场景。 */
  sceneId?: string
  /** 已在跑时是否强制重启（换幕与「重启」按钮都走它）。 */
  restart?: boolean
}

export interface GameStageStopRequest extends GameStageProjectRequest {
  force?: boolean
}

export interface GameStageScreenshotResult {
  /** 相对游戏产物工作区的路径（与 game_screenshot 落点同一处）。 */
  readonly path: string
  readonly width: number
  readonly height: number
}

export interface GameStageOverlayRequest extends GameRuntimeSessionRequest {
  visible: boolean
}

export interface GameStageEntitySummary {
  readonly id: string
  readonly from: Nullable<string>
  readonly tags: readonly string[]
  readonly componentNames: readonly string[]
}

export interface GameStageRuntimeError {
  readonly signature: string
  readonly message: string
  readonly source: 'compile' | 'console' | 'runtime'
  readonly file: Nullable<string>
  readonly line: Nullable<number>
  readonly count: number
  readonly lastAt: number
}

/**
 * 性能格。**每个指标都可能是 null**——运行时没采到就是没采到，舞台整格不渲染，
 * 绝不用 0 或 `--` 冒充「未知」。
 */
export interface GameStagePerfSnapshot {
  readonly fpsAverage: Nullable<number>
  readonly fpsMinimum: Nullable<number>
  readonly frameMsP50: Nullable<number>
  readonly frameMsP95: Nullable<number>
  readonly entityCount: number
}

export interface GameStageDebugSnapshot {
  readonly sceneId: Nullable<string>
  readonly sceneEntityCount: Nullable<number>
  readonly elapsedMs: Nullable<number>
  readonly entities: readonly GameStageEntitySummary[]
  readonly entityTotal: number
  readonly errors: readonly GameStageRuntimeError[]
  readonly errorTotal: number
  /** 运行时答不出性能就是 null；不要为了「表格好看」造一份零值。 */
  readonly perf: Nullable<GameStagePerfSnapshot>
}
