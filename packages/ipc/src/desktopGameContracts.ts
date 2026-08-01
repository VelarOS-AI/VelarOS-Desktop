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
  readonly devCommand: string
  readonly devPort: number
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
 * 「这个工程此刻能不能被启动」的机械体检。
 *
 * 每一格都是一条可验证的磁盘/运行态事实，**没有综合评分**：舞台把它们逐条摊给人看，
 * 人自己就知道缺哪一环。合成一个 `canRun: boolean` 会让「为什么不能跑」重新变成黑盒。
 */
export interface GameStageReadiness {
  readonly hasProjectManifest: boolean
  readonly hasEntryScene: boolean
  /** 工程摘要读不出来（连启动命令都不知道）时为 null，此时没有这一行可渲染。 */
  readonly devCommand: Nullable<GameStageDevCommandCheck>
  readonly hasNodeModules: boolean
  /**
   * 本会话是否已装配游戏运行端口。
   *
   * 它**不是**磁盘事实：运行端口活在主进程内存里，应用重启后为 false，直到该会话跑过
   * 一个 agent 回合或壳自己把端口建起来。舞台必须如实区分「工程缺东西」与「端口还没建」。
   */
  readonly hasRuntimeHost: boolean
}

export interface GameStageSnapshot {
  readonly runtime: GameRuntimeState
  /** 会话绑定的工程根；没有活跃根时为 null（此时整个舞台无从谈起）。 */
  readonly projectRoot: Nullable<string>
  /** 工程摘要；目录里还没有可读的 game.project.json 时为 null。 */
  readonly overview: Nullable<GameStageProjectOverview>
  readonly readiness: GameStageReadiness
}

export interface GameStageRunRequest extends GameRuntimeSessionRequest {
  /** 目标场景 id；省略即工程入口场景。 */
  sceneId?: string
  /** 已在跑时是否强制重启（换幕与「重启」按钮都走它）。 */
  restart?: boolean
}

export interface GameStageStopRequest extends GameRuntimeSessionRequest {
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
