/**
 * 域：外部 agent 引擎接入层的**契约单源**（Claude Code / Codex，pi 留口）。
 *
 * ## 这一层解决什么
 * Claude Code / Codex 是**完整外部 agent**——自带工具、自管上下文与压缩、有自己的会话账本。
 * 接入形态是「以对方为主体，Velar 打辅助」：Velar 负责渲染增强、原生审批、登录探针、记忆注入、
 * 工作区绑定，**不**负责替它决定调什么工具、怎么压上下文。本文件只定义形状，不含任何行为。
 *
 * ## 三条硬边界（改这些会破什么）
 *  1. **归一化目标 = `AgentEvent` 子集，不造第二套事件词汇**（见 {@link EngineStreamItem}）。
 *     由此 ChatStreamBridge / chatStreamProtocol / 快照回放 / 渲染卡片全复用，零第二渲染路。
 *     自造一套 `EngineEvent` 就等于给引擎会话开第二条渲染管线，历史上这类分叉必然漂。
 *  2. **调用/沙箱/续跑模板全部是数据**（见 {@link EngineDescriptor}）。两家 CLI 旗标漂移很快，
 *     漂移应当改声明而不是改代码；危险旗标（skip-permissions / bypass-sandbox）不进任何档。
 *  3. **凭据零经手**：引擎用用户自己的订阅或 key（钥匙串 / 家目录），Velar 不注入不存储不读取。
 *     `EngineDescriptor` 里刻意没有任何凭据字段，这是判决不是遗漏。
 *
 * ## 从哪读起
 * `EngineDescriptor`（引擎是什么）→ `EngineDialectAdapter`（引擎事件怎么变成 AgentEvent）→
 * `EngineTurnWalRecord`（崩溃后凭什么把一轮接回来）。
 */
import type { AgentEvent, AppLocale, ApprovalDecision } from '@velaros-ai/agent/protocol'

/**
 * 声明里每一句**给用户看的文案**的形态：按语言给全套，不给成品单语字符串。
 *
 * 判决（第三轮终验抓出来的）：descriptor 住在 main，renderer 把 `label` 原样交给组件库，链路上
 * 没有任何 translate——于是 en-US 用户在引擎会话里看到「审批 / 按需询问 / 不询问 / 语气」夹在
 * 一片英文界面里。反过来让 main 传 i18n **键**同样不行：那要求 renderer 的消息表为每个引擎各补
 * 一份键，等于「新接一个引擎要回头改 renderer」，正是 §五之三 判决要消灭的形态。
 *
 * 所以：文案的所有者是**引擎自己**，形态是「每种语言一份」，renderer 只按当前 locale 取一格。
 * 缺一种语言即编译红（`Record<AppLocale, string>` 是全量的），不会退化成「英文界面里的中文」。
 */
export type EngineLocalizedText = Record<AppLocale, string>

/** 引擎 id 闭集。`pi` 只占枚举位，v1 不实现（留口是为了让方言表从一开始就不是二值）。 */
export type EngineId = 'claude-code' | 'codex' | 'pi'

/**
 * 方言 id：一个方言一个适配器文件。
 *
 * `jsonl-exec` 是**朴素档**（一次性 `exec --json` 行流），富档拿不到时的兜底形态，也是 pi 预留位。
 */
export type EngineDialectId = 'claude-agent-sdk' | 'codex-app-server' | 'jsonl-exec'

/**
 * 沙箱档。`default` = 工作区内自动、区外弹原生确认卡；`full-access` = **放开**。
 *
 * ## `full-access` 是什么（2026-08-07 用户签字放开，别当默认值读）
 * 它落到两家的**危险档**：claude 走 `permissionMode: 'bypassPermissions'`（配套
 * `allowDangerouslySkipPermissions: true`），codex 走 `sandbox: 'danger-full-access'` +
 * `approvalPolicy: 'never'`。语义是「工作区内外任意读写执行、一次都不问」，不是「不问就拒」。
 *
 * 上一版这里写的是「两档都不含危险旗标——安全铁律」，取值域是 `default | unattended`
 * （unattended = 不弹卡但也不放行：codex 越界即失败、claude 连工作区内编辑一起拒）。
 * 判决改动的是**产品口径**：用户要的两档是「按需」与「完全访问」，而把 unattended 重贴成
 * 「完全访问」会让标签与行为相反（claude 那档实际什么都改不了）。所以换的是档位本身，
 * 不是标签。`unattended` 已整档删除——没有任何入口选得到它，留着就是死配置。
 *
 * 仍然成立的边界：凭据仍全程在 CLI 手里；档位由用户在输入区显式选择，初始态恒是 `default`
 * （fail-closed，见两份 `ApprovalProfileControl` 的 `initial`）。
 */
export type EngineSandboxProfileId = 'default' | 'full-access'

/** 调用模板里的续跑句柄占位符。展开由调用方做，descriptor 只存模板。 */
export const ENGINE_SESSION_ID_PLACEHOLDER = '{sessionId}'

/** 调用模板里的工作区根占位符（`--add-dir` / `--cd` 这类参数用）。 */
export const ENGINE_WORKSPACE_ROOT_PLACEHOLDER = '{workspaceRoot}'

/**
 * 能力位图：UI 与跑分按此**诚实降级**，而不是试探。
 *
 * 判据：两家能力差异真实存在（Claude Code 有 `canUseTool` 审批回调，codex 走 app-server 的审批
 * 请求；成本上报只有一家给）。把差异写成位图而不是 try/catch 探测，界面才能在一轮都没跑之前
 * 就说清「这个引擎没有审批回调」。
 */
export interface EngineCapabilities {
  /** 是否有增量流（否则只能整轮出结果）。 */
  streaming: boolean
  /** 是否上报自身工具调用的开始/结束（否则渲染只有文本）。 */
  toolEvents: boolean
  /** 是否有原生审批回调（否则 Velar 的确认卡接不上，只能靠沙箱兜底）。 */
  approvalCallback: boolean
  /** 是否支持按会话句柄续跑（reattach 的前提）。 */
  resume: boolean
  /** 是否能消费 MCP（后续「Velar 手借外脑」批的接口面）。 */
  mcpConsumer: boolean
  /** 是否上报用量/成本。 */
  costReport: boolean
}

/**
 * 调用参数模板（纯数据，占位符见本文件常量）。
 *
 * 三格分工：`dialectArgs` 起**富档**的传输通道（常驻进程），`turnArgs`/`resumeArgs` 是
 * **headless 兜底**（一次性 exec）。富档拿不到时降级走后两格，两条路的旗标因此都在声明里。
 */
export interface EngineInvocationTemplate {
  /**
   * 启动方言传输通道的参数。
   *
   * 空数组是合法值且有明确含义：该方言的 SDK 自己负责 spawn CLI，宿主不另起进程
   * （`claude-agent-sdk` 即如此），不是「忘了填」。
   */
  dialectArgs: readonly string[]
  /** headless 单轮调用参数模板。 */
  turnArgs: readonly string[]
  /** headless 续跑参数模板；`capabilities.resume === false` 时为空数组。 */
  resumeArgs: readonly string[]
}

/**
 * 引擎的 CLI 连接面：只复用 Host 公共 `CliProbeTarget` 的 executable / probe 形状。
 *
 * 去掉 `toolName` 是判决：引擎**不暴露成 agent 工具**。把引擎包成 Velar 的一把手就回到了
 * 「双 agent loop 打架」，正是接入形态否决掉的路。
 *
 * 安装与鉴权引导走 {@link EngineSetupDeclaration}（多语），不在连接面重复声明；这样探针与
 * renderer 就绪卡共享同一份事实，不会长出第二套安装说明。
 */
export interface EngineConnectorDefinition extends CliProbeTarget {
  name: string
  capabilities: readonly string[]
}

/**
 * 引导里的一条可执行命令。命令本身不翻译（它是要照抄进终端的字面量），标签翻译。
 */
interface EngineSetupCommandDeclaration {
  label: EngineLocalizedText
  command: string
  /** 仅在这些平台展示（`process.platform` 值）。 */
  platforms?: readonly NodeJS.Platform[]
}

/** 一步安装或鉴权引导（**全部文案多语**：这一份直通 renderer 的就绪卡）。 */
export interface EngineSetupStepDeclaration {
  title: EngineLocalizedText
  description: Nullable<EngineLocalizedText>
  commands: readonly EngineSetupCommandDeclaration[]
  documentationUrl: Nullable<string>
  nextSteps: readonly EngineLocalizedText[]
}

/**
 * 引擎的安装与鉴权引导。**两步都必填**：新接一个引擎必须当场把两种失败态的自救说清楚，
 * 而不是让就绪卡退到 Velar 那句「请检查本机 CLI 安装状态后重试」——那句话对任何引擎都不算引导。
 */
interface EngineSetupDeclaration {
  install: EngineSetupStepDeclaration
  auth: EngineSetupStepDeclaration
}

/**
 * composer 控件闭集：引擎会话的输入区**只渲染这里列出的控件**。
 *
 * 判决（这一整格存在的理由）：真机截图抓到 engine 会话的输入区还在显示 Velar 自己的
 * provider/模型选择器与运行档——外部引擎一个都不读，界面在让用户
 * 配一个引擎根本不看的东西。修法**不是**在 composer 里写 `engineId === 'codex' ? … : …`：
 * 那种写法每接一个引擎都要回头改 composer，而本轮已经在三处栽在「抄一份闭集，它不跟着注册表长」。
 * 所以引擎自报能力声明，composer 查表渲染。
 *
 * 新增控件位的顺序是：先在本闭集加一位 → 在需要它的引擎 descriptor 里声明 → composer 自动渲染。
 */
export type EngineComposerControlId = 'model' | 'reasoning' | 'approval' | 'personality'

/**
 * 控件的**渲染形态**——输入区按它分派，不按 `id` 分派。
 *
 * 判决（这一格是本轮第二次踩同一坑后加上的）：第一版实现按 id 分派，写成
 * `if (control.id !== 'personality') return []`。后果是两个引擎都声明了的审批档静默消失，
 * 且此后任何新控件位都会**无诊断地不渲染**——又一份「抄的闭集不跟着注册表长」。
 * 改成按 kind 分派后，渲染器的 `switch` 带 never 收尾：加一种形态不实现就是编译红。
 *
 * 形态同时决定取值域从哪来，因此不再另设 `source` 轴（同一件事两个字段必漂）：
 * 目录格与档位格的取值域**运行时问引擎**，闭集格的取值域就写在声明里。刻意不给型号兜底表：
 * 手抄的型号清单当天过期，而「显示引擎其实没有的型号」比「暂时没有选择器」坏得多。
 */
export type EngineComposerControlKind = 'model-catalog' | 'reasoning-tier' | 'choice'

export interface EngineComposerControlOption {
  value: string
  label: EngineLocalizedText
  description?: EngineLocalizedText
  /**
   * 这一档要不要按**危险**画（红字）。
   *
   * 声明轴而不是渲染层按取值名判断：「哪一档危险」是引擎自己才知道的事实（`full-access` 落到
   * 两家的 bypass/danger 档），渲染层照着画。写死 `value === 'full-access'` 就是又抄一份闭集，
   * 下一个引擎的危险档名字不一样就悄悄画成普通档。
   */
  tone?: 'danger'
}

/**
 * 「跟随引擎自己的配置」这一取值。语义 = 本轮**整格不发**该字段。
 *
 * 带 `velar:` 前缀是因为两家协议里这些档的取值域都是「引擎自报的字符串」，命名空间前缀不会与之
 * 相撞；它**永远不会被发出去**（{@link EngineComposerControlInitialValue} 的判决），只在
 * renderer 的取值域里存在，用来把「用户一格都没碰」表达成一个可见、可回退的显式档。
 */
export const ENGINE_DEFAULT_CONTROL_VALUE = 'velar:engine-default'

/**
 * 这一格的**初始态**——用户一格都没碰时生效的取值。
 *
 * ## 判决（第四轮的主线，四条缺陷同一个根）
 * 「**未知 / 未选**」与「**显式选了某个值**」被挤进同一个取值来表达，界面因此说谎：
 *  - codex 推理档：草稿为空时回落 `model/list` 自报的**模型缺省**（实测 low/medium/high），于是
 *    `turn/start` 每一轮都带 `effort:'medium'`，把用户 `~/.codex/config.toml` 的
 *    `model_reasoning_effort = "xhigh"` 静默顶掉，滑杆还高亮 medium；
 *  - codex 语气档：`defaultValue` 是协议的显式值 `none`（= 不要人格），标签却写「默认」，于是
 *    `personality = "pragmatic"` 从第一轮起失效，而 omit（唯一尊重 config 的路径）在取值域里
 *    根本不存在。
 *
 * 修法不是再加一层 if，而是**用类型把两种意图分开**：这一格是判别联合，声明方必须当场表态。
 *  - `engine-default`：引擎自己有一份配置（`config.toml` / CLI 缺省）。初始态 = 整格不发；
 *    取值域里因此多一格**显式的**「跟随引擎设置」，用户能看见、能选回来。文案由引擎自己写
 *    （「跟随 Codex 的 config.toml」与「跟随 Claude Code 的缺省」不是同一句话）。
 *  - `explicit`：引擎那边**没有**可follow的配置面，Velar 必须给一个值（如审批档 = 安全轴，
 *    fail-closed 要求它是显式的 `default`）。
 *
 * 判据一句：**`'medium'` 不许同时表达「用户选了 medium」和「用户什么都没选」。**
 */
export type EngineComposerControlInitialValue =
  | {
      kind: 'engine-default'
      /** 「跟随引擎设置」这一档在取值域里的显示名。 */
      label: EngineLocalizedText
      /** 这一档到底会发生什么（引擎自己的话；说清它读的是哪份配置）。 */
      description: EngineLocalizedText
    }
  | { kind: 'explicit'; value: string }

/**
 * **取值域由引擎运行时上报**的轴（模型目录 / 推理档）只许 `engine-default` 这一种初始态。
 *
 * ## 判决（第七轮 ①：第四轮那条判据的第七例，也是危害最大的一例）
 * `explicit` 的语义是「引擎那边没有可 follow 的配置面，Velar 必须钉一个值」。这句话对**闭集轴**
 * 成立（审批档的取值域就写在同一份声明里，初始值与取值域同批写同批审），对**运行时取值域的轴**
 * 不成立：型号下架 / 改名的当天，Velar 钉的那个值就落到取值域外了。
 *
 * 落到域外之后链路是这样的：`resolveControlValue` 判「初始态的显式值不在取值域内 → 整格不发」
 * 回 `omit`，而取值域里**没有**能显示 omit 的那一档——「跟随引擎设置」是由 `engine-default`
 * 派生出来的，`explicit` 声明没有它。于是渲染层拿不到诚实的显示值，只能从目录里挑一个真型号
 * 显示：**界面显示一条真型号、本轮却一个 `model` 字段都不发**。
 *
 * 所以修法不是在渲染层再加一层 if，而是**让这种声明写不出来**：这两个轴的 `initial` 收窄到
 * 这个类型，新接引擎写 `explicit` 当场编译红。
 */
type EngineComposerRuntimeDomainInitialValue = Extract<
  EngineComposerControlInitialValue,
  { kind: 'engine-default' }
>

interface EngineComposerControlBase {
  id: EngineComposerControlId
  /** 控件标题（引擎自己的产品词汇，与 Velar 的运行档/思考深度不是一回事）。 */
  label: EngineLocalizedText
  hint: EngineLocalizedText
}

/** 模型目录格：取值域 = 引擎运行时上报的模型清单（声明里不带任何型号）。 */
interface EngineComposerModelCatalogControl extends EngineComposerControlBase {
  kind: 'model-catalog'
  /**
   * 初始态（必填）——**模型轴是同一条判据的第七例**（第五轮 ⑥）。
   *
   * 上一版这一格没有 `initial`，解析器无条件把 `models.find(isDefault) ?? models[0]` 写进覆盖项。
   * 后果最狠的是 `claude`：它的 `ModelInfo` 没有任何缺省标记（方言只能全写 `isDefault: false`），
   * 于是用户在 `Claude Code` 里 `/model opus`（落 `~/.claude/settings.json`）、回到本产品一格
   * 不碰直接发，**每一轮都跑在挑出来的 `models[0]` 上**，而取值域里没有任何一档能退回
   * 「跟随引擎自己的模型设置」。
   *
   * 与推理档 / 语气档共用同一个判别联合，因此也共用同一处翻译（渲染层的 `resolveControlValue`）：
   * `engine-default` ⇒ 本轮整格不发 `model`，引擎读自己的配置；取值域里多一格显式可选回来的
   * 「跟随引擎设置」。两家都是 `engine-default`（`codex` 读 `~/.codex/config.toml` 的 `model`，
   * `claude` 读 `~/.claude/settings.json` 的 `model` 与命令行的 `/model`），但文案分开写：
   * 「跟随 Codex 的配置」与「跟随 Claude Code 的设置」不是同一句话。
   *
   * **类型只收 `engine-default`**（第七轮 ①）：判据全文见
   * {@link EngineComposerRuntimeDomainInitialValue}——取值域是引擎当场自报的，`explicit` 一旦
   * 落到域外就会退化成「显示一条真型号、本轮却不发 `model`」。
   */
  initial: EngineComposerRuntimeDomainInitialValue
}

/**
 * 推理档格：取值域 = **所选模型**自报的档位。
 *
 * 逐模型不是逐引擎（两家协议都是逐模型给的）：换模型必须重算这一格，并丢掉新模型不认的取值。
 */
interface EngineComposerReasoningTierControl extends EngineComposerControlBase {
  kind: 'reasoning-tier'
  /**
   * 初始态（必填）。两家目前都是 `engine-default`——它们各有一份自己的推理档配置
   * （codex 的 `~/.codex/config.toml` `model_reasoning_effort`、claude CLI 自己的缺省）。
   *
   * **模型自报的 `defaultReasoningEffort` 不是这一格**：那是协议给的「这个模型通常跑哪档」，
   * 是**展示提示**，不是用户的选择。上一版拿它当草稿为空时的回落值发出去，等于 Velar 替用户
   * 顶掉了引擎自己的配置。
   *
   * 与模型格同样只收 `engine-default`（第七轮 ①）：档位取值域也是所选模型运行时自报的。
   */
  initial: EngineComposerRuntimeDomainInitialValue
}

/** 闭集单选格：取值域就在声明里（协议闭集，如 personality / 审批档）。 */
export interface EngineComposerChoiceControl extends EngineComposerControlBase {
  kind: 'choice'
  /**
   * 显式取值域（协议闭集）。**不含**「跟随引擎设置」那一档：它由
   * {@link EngineComposerControlInitialValue} 的 `engine-default` 形态派生，取值恒为
   * {@link ENGINE_DEFAULT_CONTROL_VALUE}——写进 options 就会出现两处定义同一档。
   */
  options: readonly EngineComposerControlOption[]
  /** 初始态（必填，见 {@link EngineComposerControlInitialValue} 的判决）。 */
  initial: EngineComposerControlInitialValue
  /**
   * 这一格**是否逐模型**（必填，不给默认值：新增闭集控件必须当场表态）。
   *
   * 为真时它的可用性取决于所选模型（如 codex 的 personality：`model/list` 逐模型给
   * `supportsPersonality`），因此**问不到模型目录时整格不渲染**——不知道跑哪个模型就渲染一个
   * 可能被静默忽略的档，正是这一批要消灭的形态（用户选了「亲和」、界面一直显示已选、引擎没读）。
   * 为假时它是 Velar 自己的轴（如审批档 = 沙箱档），与模型无关，目录不可用也照常渲染。
   */
  modelScoped: boolean
}

/** 一格 composer 控件的声明。 */
export type EngineComposerControlDeclaration =
  | EngineComposerModelCatalogControl
  | EngineComposerReasoningTierControl
  | EngineComposerChoiceControl

/**
 * 目标模式在该引擎的落法。
 *  - `thread-goal`：引擎有原生线程目标 RPC。
 *  - `prompt-guidance`：方言注入 VelarOS 持续目标语义。
 * 两种机制都只表达任务姿态，不改变沙箱与审批边界。
 */
export type EngineGoalModeMechanism = 'thread-goal' | 'prompt-guidance'

export interface EngineGoalModeDeclaration {
  mechanism: EngineGoalModeMechanism
  /**
   * 开关在输入区显示的名字与说明。**这两格必须描述引擎真跑的那件事**。
   *
   * 判决（第三轮终验最重的一条）：这两格声明了却在 renderer 一处都没渲染，输入区照旧显示 Velar
   * 自己那句「目标模式：模型会持续推进，直到目标完成」，而引擎本轮跑的是另一件事。文案单源在
   * 这里，renderer 只负责取当前 locale 那一格。**别再把「只读」写进这两格**：只读是沙箱轴的事，
   * 与目标模式已拆开（2026-08-06）。
   */
  label: EngineLocalizedText
  hint: EngineLocalizedText
}

/**
 * 引擎的 composer 能力声明（纯数据）。
 *
 * **刻意只声明「支持什么」，不列「不支持什么」**：Velar 专属控件（运行档 / 思考深度 /
 * 提示词特性 / 技能 / 手工测试）在引擎会话里一律隐藏，这条判断在 composer 装配层写**一次**，
 * 不要求每个引擎各维护一份否决清单——否则新增引擎又是一处「忘了排除」的静默破口。
 */
export interface EngineComposerDeclaration {
  controls: readonly EngineComposerControlDeclaration[]
  goalMode: Nullable<EngineGoalModeDeclaration>
}

/** 一个外部 agent 引擎的声明式描述符（纯数据；行为在 driver / dialect）。 */
export interface EngineDescriptor {
  id: EngineId
  name: string
  connector: EngineConnectorDefinition
  /**
   * 安装 / 鉴权引导（**多语，直通就绪卡**）。
   *
   * 与 `connector` 分开：连接面只管可执行文件和探针，这一份是给人看的界面文案。
   */
  setup: EngineSetupDeclaration
  dialect: EngineDialectId
  invocation: EngineInvocationTemplate
  sandboxProfiles: Record<EngineSandboxProfileId, readonly string[]>
  /**
   * 能力位图。**别和 `connector.capabilities` 搞混**：那一格是连接器继承下来的展示用标签
   * （字符串数组，只影响筛选与图标），这一格是决定 UI 与跑分怎么降级的行为位。
   */
  capabilities: EngineCapabilities
  /**
   * 输入区能力声明。与 {@link EngineCapabilities} 分成两格是刻意的：那一格答「UI 与跑分怎么
   * 降级」，这一格答「输入区渲染哪些控件、每个控件的取值域是什么」。混成一格会让两个消费者
   * 互相绑架——加一个控件位就得动跑分的降级判断。
   */
  composer: EngineComposerDeclaration
  /**
   * 引擎自家会话账本目录，**相对用户主目录**（`.claude/projects` / `.codex/sessions`）。
   * 只登记不搬家：Velar 不解析、不复制、不清理这些文件——那是引擎自己的持久化领地。
   */
  sessionHome: string
}

/** 审批种类；`unknown` 是兜底档，方言认不出的请求也必须能落卡而不是被吞掉。 */
export type EngineApprovalKind = 'tool-use' | 'apply-patch' | 'command-exec' | 'unknown'

/**
 * 一条挂起的引擎审批。
 *
 * `payload` 刻意是不透明记录：Velar 只渲染与回传，不解释方言语义。解释它就等于在抽象层之外
 * 复制一份方言知识，两处必漂。
 */
export interface EnginePendingApproval {
  approvalId: string
  turnSeq: number
  kind: EngineApprovalKind
  /**
   * 确认卡标题（方言给的一句话摘要）。
   *
   * **多语而不是成品字符串**（第四轮 ⑤）：这一格经协调器落进
   * `ChatRuntimeEvents.awaitingConfirmation`，是**用户可见**的确认卡正文。上一版方言直接写
   * 「Codex 请求修改工作区文件」，en-US 界面里必然出中文。类型改成多语后，新方言想塞单语
   * 字符串就是编译红——比任何新增的字符串扫描检查都便宜。
   *
   * 引擎/CLI 自己回报的一句话（claude 的 `options.title`）不是 Velar 的文案，两格填同一份即可
   * （见 `sameEngineText`）——那是引擎的产品词汇，Velar 不代它翻译。
   */
  title: EngineLocalizedText
  /** 确认卡正文；方言没给就是 null，不要用空串冒充「有正文」。 */
  detail: Nullable<EngineLocalizedText>
  payload: Readonly<Record<string, unknown>>
  requestedAt: number
}

/**
 * 审批结论：直接复用既有的 {@link ApprovalDecision} 信封。
 *
 * 不新造 verdict 类型是刻意的——审批走既有确认链（`Chat_Provide*`），另造一个形状只会在
 * 路由处多一次翻译，且两份「批准」的语义迟早分叉。
 */
export type EngineApprovalVerdict = ApprovalDecision

/**
 * 归一化流里来自引擎的 `AgentEvent` 子集。
 *
 * 只收这六种：文本、思考、工具三件套、notice。刻意排除的：
 *  - `turn-context` / `worker-thread` / `runtime` —— 那是 Velar 自己的执行语义，引擎不产生；
 *  - `assistant-generated-file` / `assistant-source` —— 引擎产物走工作区文件，不走内联附件。
 * 需要新增时在这里加一项，而不是在方言里塞自定义 type。
 */
export type EngineStreamAgentEvent = Extract<
  AgentEvent,
  {
    type: 'text-delta' | 'reasoning-delta' | 'tool-start' | 'tool-progress' | 'tool-done' | 'notice'
  }
>

/** 审批请求条目：归一化流里**唯一**的非 AgentEvent 成员。 */
export interface EngineApprovalRequestItem {
  seq: number
  kind: 'approval-request'
  approval: EnginePendingApproval
}

/** 引擎在一轮中等待的结构化提问；渲染仍走 Platform 现有 awaiting-input 卡。 */
export interface EnginePendingInput {
  inputId: string
  turnSeq: number
  question: string
  requestedAt: number
}

export interface EngineInputRequestItem {
  seq: number
  kind: 'input-request'
  input: EnginePendingInput
}

/**
 * 归一化流条目 = `AgentEvent` 子集 + 单调 seq，外加审批请求。
 *
 * **判别方式**：带 `kind` 的是审批请求，带 `type` 的是 AgentEvent 直译。两个判别字段而不是一个，
 * 是为了让 AgentEvent 成员保持**原样可转发**——多塞一个 `kind` 就得在转发前剥字段，
 * 「零第二渲染路」也就名存实亡。
 *
 * `seq` 由方言适配器逐条单调递增，是 WAL 里 `lastEventSeq` 的唯一来源（reattach 靠它去重）。
 */
export type EngineStreamItem =
  ({ seq: number } & EngineStreamAgentEvent) | EngineApprovalRequestItem | EngineInputRequestItem

/** turn 的生命周期状态。`orphaned` = 进程没了但 WAL 还停在 running（重启扫描时判定）。 */
export type EngineTurnState = 'running' | 'completed' | 'aborted' | 'failed' | 'orphaned'

/**
 * turn WAL 记录：**turn 开始前先写**，引擎回报会话句柄后补写。
 *
 * 不变量：
 *  - `(velarSessionId, turnSeq)` 唯一，`turnSeq` 在一条会话内单调递增；
 *  - `state === 'running'` 的记录在进程重启后一律先判 `orphaned`，再由 reattach 决定补收还是弃掉；
 *  - `pendingApprovals` 是**权威**的挂起集：重启后确认卡从它重建，不从内存快照重建。
 */
export interface EngineTurnWalRecord {
  velarSessionId: string
  engineId: EngineId
  /** 引擎自己的会话句柄；首轮为 null，引擎回报后补写（续跑靠它）。 */
  engineSessionId: Nullable<string>
  turnSeq: number
  lastEventSeq: number
  /** 已桥接给 chatStreamProtocol 的文本字符数；原生补拉整段文本时按此裁掉已交付前缀。 */
  deliveredTextChars: number
  pendingApprovals: EnginePendingApproval[]
  startedAt: number
  state: EngineTurnState
}

/**
 * 引擎自报的一档推理力度。
 *
 * 值域**不是闭集**：Codex 协议把它定义成「由模型自报的非空字符串」，Claude 侧则是逐模型的
 * `supportedEffortLevels`。所以这里只存引擎给的原样值 + 它自己的文案，绝不硬编 low/medium/high。
 */
export interface EngineReasoningEffortOption {
  value: string
  label: string
  description: Nullable<string>
}

/** 引擎自报的一个可选模型。 */
export interface EngineModelOption {
  value: string
  label: string
  description: Nullable<string>
  isDefault: boolean
  /** 该模型支持的推理档；空数组 = 这个模型没有推理档轴。 */
  reasoningEfforts: readonly EngineReasoningEffortOption[]
  defaultReasoningEffort: Nullable<string>
  /**
   * 这个模型**不支持**的闭集控件位。
   *
   * 判决：能力是**逐模型**的，不是逐引擎的。Codex 的 `model/list` 就是逐模型上报
   * `supportsPersonality`（实测默认模型 gpt-5.6-sol 为 false，只有 5.5 及更早为 true），
   * 而引擎级声明只能表达上界。第一版把这一格丢了，于是默认模型上渲染出一个引擎读不到的
   * 「语气」选择器——用户选了「亲和」、请求带上 personality、被静默忽略，界面却一直显示已选。
   *
   * 用「不支持清单」而不是「支持清单」：缺席即按引擎级声明放行，新增控件位不必逼所有方言
   * 同批上报；方言拿不到判据时**不许**猜，留空并由引擎声明兜底。
   */
  unsupportedControlIds: readonly EngineComposerControlId[]
}

/**
 * 运行态模型目录。
 *
 * `available: false` 表示这次没问到（未登录 / CLI 起不来 / 协议不给），此时 UI 整格不渲染模型
 * 与推理档，而不是显示一份编造的清单。
 */
export interface EngineModelCatalog {
  engineId: EngineId
  available: boolean
  /**
   * 问不到的原因，**多语**（第五轮 ③）。
   *
   * 这一格的注释此前写着「是给诊断看的，不是给用户当唯一提示的」——第四轮把它接成了模型菜单里
   * 那行禁用诊断的正文，它从那时起就是**用户可见文案**，而类型仍是 `string`，于是 main 的成品
   * 中文直达组件库（typecheck 拦不住）。判决与就绪卡 / 确认卡同一条：main 不许往 renderer 塞
   * 成品单语文案，所以改字段类型让编译器拦。
   *
   * 引擎 / CLI 自己回报的原文用 `sameEngineText` 包一层（Velar 不代它翻译）；Velar 自己写的
   * 那一句（「未上报可用模型」之类）逐语言写全。
   */
  reason: Nullable<EngineLocalizedText>
  models: readonly EngineModelOption[]
}

/**
 * 一轮的引擎侧覆盖项——**全部由输入区控件产生，全部在方言里才翻译成方言参数**。
 *
 * 「翻译只在 dialect」是既有判决（见 {@link EngineDialectAdapter}）：抽象层携带中立字段，
 * `permissionMode: 'plan'` / `turn/start.effort` / `thread/goal/set` 这些方言词只出现在各自
 * 的适配器里。放到上层就等于把两家协议知识复制进会话层，两处必漂。
 */
export interface EngineTurnOverrides {
  /** 引擎自报的模型值（原样透传，不做归一）。 */
  model?: string
  /** 引擎自报的推理档值（原样透传）。 */
  reasoningEffort?: string
  /** personality 之类的协议闭集档，原样透传给方言。 */
  personality?: string
  /**
   * 审批档 = Velar 的沙箱轴两档（`default` 弹原生确认卡 / `full-access` 全放开）。
   *
   * 刻意复用 {@link EngineSandboxProfileId} 而不新造一套「原生审批策略」枚举：安全轴分家的后果
   * 是「界面显示按需询问、实际跑的是不问」。协调器把它落到 `EngineSessionRunRequest.sandboxProfile`
   * （方言唯一读的那一格），因此全链仍只有一个权威源。`full-access` 的含义与代价见该类型的判决。
   */
  approvalProfile?: EngineSandboxProfileId
  /**
   * 目标模式开着。
   *
   * 中立布尔而不是机制名：机制怎么落由方言按自己的 `composer.goalMode.mechanism` 决定。
   */
  goalMode?: boolean
  /** 目标模式的目标正文（`thread-goal` 机制用它当 objective）。 */
  goalObjective?: string
  /**
   * VelarOS 计划模式。它是“边实施边维护计划”，不是只读沙箱。
   * 外部引擎通过方言提示词读取，安全边界仍只由 approvalProfile 决定。
   */
  planMode?: boolean
}

/** 单轮请求。prompt 已由上游拼好（turn-context chips 与记忆召回是纯文本前缀，引擎无感知）。 */
export interface EngineTurnRequest {
  velarSessionId: string
  /** Velar WAL 的当前 turn 序号；审批条目必须逐字带回这一值。 */
  turnSeq: number
  /** 续跑句柄；null = 首轮。 */
  engineSessionId: Nullable<string>
  prompt: string
  /** 引擎的工作目录 = 会话绑定的项目根；沙箱档以它为写边界。 */
  workspaceRoot: string
  sandboxProfile: EngineSandboxProfileId
  /** 输入区控件产生的本轮覆盖项；缺省 = 全部走引擎自己的默认。 */
  overrides: EngineTurnOverrides
  signal: AbortSignal
  /** 引擎首次回报原生会话句柄时立即补写 WAL；调用方不得等到 turn 结束。 */
  onEngineSessionId(engineSessionId: string): Promise<void>
}

/** 重启补收请求；方言只能按原生协议能力恢复，不能伪造仍可 resolve 的审批。 */
export interface EngineReattachRequest {
  velarSessionId: string
  engineSessionId: string
  turnSeq: number
  lastEventSeq: number
  deliveredTextChars: number
  pendingApprovals: readonly EnginePendingApproval[]
  workspaceRoot: string
  signal: AbortSignal
  onTerminalState(state: Extract<EngineTurnState, 'completed' | 'aborted' | 'failed'>): void
}

/**
 * 方言适配器：**只做翻译，禁长业务**。
 *
 * 记忆注入 / 渲染增强 / 跑分采集一律在抽象层之外消费归一化流。判据：方言文件是两家 CLI 协议
 * 漂移的接触面，业务混进来就会跟着协议一起被重写。
 */
export interface EngineDialectAdapter {
  readonly dialect: EngineDialectId
  startTurn(request: EngineTurnRequest): AsyncIterable<EngineStreamItem>
  reattach(request: EngineReattachRequest): AsyncIterable<EngineStreamItem>
  approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void>
  listPendingInputs(): readonly EnginePendingInput[]
  provideInput(inputId: string, answer: string): Promise<void>
  cancel(): Promise<void>
  close(): Promise<void>
  /**
   * 问引擎自己的模型目录（含每个模型支持的推理档）。
   *
   * 只读探针，不影响会话状态。实现必须自己吞掉「未登录 / 起不来 / 协议不给」并回
   * `available: false` —— 让输入区首帧不至于因为一次探测失败整块崩掉。
   */
  listModels(): Promise<EngineModelCatalog>
}

/** 方言适配器工厂：一条引擎会话一个实例（适配器持有进程/连接，不可跨会话共享）。 */
export type EngineDialectAdapterFactory = (descriptor: EngineDescriptor) => EngineDialectAdapter

/** 引擎就绪度：直接沿用连接器探针的语义，不另立一套状态词。 */
export type EngineReadinessStatus = 'ready' | 'available' | 'missing' | 'unauthenticated' | 'error'

/**
 * 引擎探针报告：状态 + 该状态下的自救引导。
 *
 * `guidance` 在 ready/available 时为 null——「失败了」不是诊断，「缺 X、装法是 Y」才是，
 * 所以引导跟着失败状态一起给出，而不是让调用方自己去 descriptor 里翻。
 */
export interface EngineProbeReport {
  engineId: EngineId
  engineName: string
  executable: string
  status: EngineReadinessStatus
  /** 已装且已鉴权（两家均使用 descriptor 声明的稳定 auth 子命令探测）。 */
  ready: boolean
  versionOutput: Nullable<string>
  error: Nullable<string>
  guidance: Nullable<EngineSetupGuidance>
}

/**
 * 探针失败时给出的一步引导（取自 descriptor 的 `setup`，按平台过滤命令后原样透传）。
 *
 * 文案**全部多语**：这份信封经 IPC 直达就绪卡，renderer 只按当前 locale 取一格。
 */
export interface EngineSetupGuidance {
  /** 需要用户做什么：装它，还是登录它。 */
  action: 'install' | 'auth'
  title: EngineLocalizedText
  description: Nullable<EngineLocalizedText>
  commands: readonly EngineSetupCommand[]
  documentationUrl: Nullable<string>
  nextSteps: readonly EngineLocalizedText[]
}

export interface EngineSetupCommand {
  label: EngineLocalizedText
  /** 要照抄进终端的字面量，不翻译。 */
  command: string
}

/** 外部 Agent 引擎使用的 CLI 进程探针配置，不含安装或产品界面语义。 */
export interface CliProbeDefinition {
  /** 判断已安装的命令参数，默认 ['--version']。exitCode=0 视为已安装。 */
  versionArgs?: readonly string[]
  /** 判断已鉴权的命令参数，如 ['auth', 'status']。不填则不检查鉴权。 */
  authArgs?: readonly string[]
  /**
   * **一次性登录**的命令参数，如 ['auth', 'login'] / ['login']。
   *
   * 语义固定：跑起来会打开浏览器走 OAuth，授权完成后进程自己退出（exitCode=0 即成功）。
   * 凭据全程由 CLI 自己保管——本进程不读 stdout 里的任何 token，也不写任何凭据文件。
   * 不填 = 这个 CLI 没有可由界面代跑的登录命令，只能给引导文案。
   */
  loginArgs?: readonly string[]
  /** 单个探针命令的硬超时，默认 10s。 */
  timeoutMs?: number
}

/** 探针只需要的稳定公共形状；引擎名称与安装流程由引擎描述符自持。 */
export interface CliProbeTarget {
  id: string
  executable: string
  defaultCwd?: string
  defaultEnv?: Record<string, string | undefined>
  probe?: CliProbeDefinition
}

/** 探针状态。 */
export type CliProbeStatus = 'ready' | 'available' | 'missing' | 'unauthenticated' | 'error'
type CliAuthStatus = 'authenticated' | 'unauthenticated' | 'unknown'

/** 探针结果。 */
export interface CliProbeResult {
  targetId: string
  executable: string
  available: boolean
  authStatus: CliAuthStatus
  status: CliProbeStatus
  versionOutput?: string
  authOutput?: string
  error?: string
}
