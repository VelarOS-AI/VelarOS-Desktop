/**
 * Wire mirror of `main/agent/engines/types.ts`.
 *
 * IPC 包不能反向 import Desktop main 实现，因而这里保留传输层镜像；新增 engine id、readiness
 * 状态或 probe 字段时必须与 main 的 `EngineId` / `EngineProbeReport` 同批修改。两者不是两套
 * 业务语义：main descriptor 仍是显示名与能力事实单源，本文件只定义可序列化边界。
 */
export type AgentEngineId = 'claude-code' | 'codex'

export type AgentEngineReadinessStatus =
  | 'ready'
  | 'available'
  | 'missing'
  | 'unauthenticated'
  | 'error'

export interface AgentEngineProbeRequest {
  engineId: AgentEngineId
}

export interface AgentEngineSetupCommand {
  label: AgentEngineLocalizedText
  /** 要照抄进终端的字面量，不翻译。 */
  command: string
}

/**
 * 安装 / 鉴权引导（**全部文案多语**；与 main 的 `EngineSetupGuidance` 同批修改）。
 *
 * 判决（第四轮 ⑤）：这一份信封直达就绪卡（`EngineReadinessCard`），路径上没有任何 translate。
 * 上一版是 main 侧的成品中文，en-US 界面必然出中文。把字段类型从 `string` 改成多语记录后，
 * 新接一个引擎往里塞单语字符串就是编译红——比新增字符串扫描脚本便宜且不会腐。
 *
 * **注意它与 CLI 连接器那一份 setup 不是同一格**：`CliConnectorDefinition.setup` 的文案是给
 * **agent** 看的（gh / lark-cli / gog 探针失败时把引导塞进工具结果让模型自己装），单语在那里是
 * 对的；引擎的 `connector` 因此结构性去掉了 `setup`，不留第二处可写。
 */
export interface AgentEngineSetupGuidance {
  action: 'install' | 'auth'
  title: AgentEngineLocalizedText
  description: Nullable<AgentEngineLocalizedText>
  commands: readonly AgentEngineSetupCommand[]
  documentationUrl: Nullable<string>
  nextSteps: readonly AgentEngineLocalizedText[]
}

export interface AgentEngineProbeReport {
  engineId: AgentEngineId
  engineName: string
  executable: string
  status: AgentEngineReadinessStatus
  ready: boolean
  versionOutput: Nullable<string>
  error: Nullable<string>
  guidance: Nullable<AgentEngineSetupGuidance>
}

/** 输入区控件位闭集；与 main 的 `EngineComposerControlId` 同批修改。 */
export type AgentEngineComposerControlId = 'model' | 'reasoning' | 'approval' | 'personality'

/**
 * 控件渲染形态闭集；与 main 的 `EngineComposerControlKind` 同批修改。
 *
 * 渲染层按它分派（不按 `id` 分派）：按 id 分派每加一格控件都要回输入区补一条 if，本轮已经在
 * 那一行栽过一次（两个引擎都声明的审批档静默消失）。
 */
export type AgentEngineComposerControlKind = 'model-catalog' | 'reasoning-tier' | 'choice'

/**
 * 声明里给用户看的文案：**按语言给全套**（与 main 的 `EngineLocalizedText` 同批修改）。
 *
 * 判决：main 不许往 renderer 塞成品单语字符串（en-US 界面里会出现中文），也不许塞 renderer 的
 * i18n 键（那要求消息表为每个引擎各补一份键 = 新接一个引擎要回头改 renderer）。文案的所有者是
 * 引擎自己，renderer 只按当前 locale 取一格。键名与 `AppLocale` 逐字同底。
 */
export interface AgentEngineLocalizedText {
  'zh-CN': string
  'en-US': string
}

/*
 * 这里曾有一个 `sameAgentEngineText(text)` 把一句话包成两语同一份。它已删除，理由不是它写得不对，
 * 而是**它当时唯一的调用点是误用**：renderer 拿它把 main 的成品中文 AppError 消息包成「多语」，
 * 绕过了刚为堵这条病加的类型门。删掉误用之后它零消费，而一个零消费的公开出口是最坏的一种假公开面
 * （code-standard §1.9「出口是挣来的，不是摊派的」）。
 *
 * **将来真需要它时再加回来**，但先确认这句话确实是**引擎 / CLI 自己回报的原文**——
 * 本地 IPC 失败、Velar 自己的诊断，都不是；那些该走 renderer 的 i18n 键。
 */

export interface AgentEngineComposerControlOption {
  value: string
  label: AgentEngineLocalizedText
  description?: AgentEngineLocalizedText
}

/**
 * 「跟随引擎自己的配置」这一取值（与 main 的 `ENGINE_DEFAULT_CONTROL_VALUE` 同批修改）。
 *
 * 语义 = 本轮**整格不发**该字段。它只在渲染层的取值域里存在，**永远不会出现在
 * `AgentEngineTurnOverrides` 里**——发出去就等于把一个引擎不认识的字符串当推理档/语气档。
 */
export const AGENT_ENGINE_DEFAULT_CONTROL_VALUE = 'velar:engine-default'

/**
 * 一格控件的**初始态**（用户一格都没碰时生效的取值）；与 main 的
 * `EngineComposerControlInitialValue` 同批修改。
 *
 * 判决（第四轮主线）：「未选」与「显式选了某个值」不许挤进同一个取值。
 * `engine-default` = 引擎自己有一份配置（`~/.codex/config.toml` / CLI 缺省），初始态整格不发，
 * 取值域里因此多一格**显式可选回来**的「跟随引擎设置」；`explicit` = 引擎没有可 follow 的配置面，
 * Velar 必须给一个值（如审批档 = 安全轴，fail-closed 要求显式）。
 */
export type AgentEngineComposerControlInitialValue =
  | {
      kind: 'engine-default'
      label: AgentEngineLocalizedText
      description: AgentEngineLocalizedText
    }
  | { kind: 'explicit'; value: string }

/**
 * **取值域由引擎运行时上报**的轴（模型目录 / 推理档）只许这一种初始态；与 main 的
 * `EngineComposerRuntimeDomainInitialValue` 同批修改。
 *
 * 判据（第七轮 ①，这条判据的第七例）：`explicit` 的语义是「Velar 钉一个值」，而这两个轴的取值域
 * 是引擎当场自报的——Velar 钉的那个值随时可能因为型号下架/改名而落到取值域外。此时解析器只能
 * 回 `omit`（整格不发），而取值域里**没有**「跟随引擎设置」那一档可以显示 omit（那一档由
 * `engine-default` 派生），渲染层于是被迫从目录里挑一个真值显示——「显示一个、其实没发」，
 * 正是第四轮以来一直在消灭的形态。
 *
 * 所以这不是「运行期再判一次」的事，是**声明期就不许表达**：`explicit` 留给取值域随声明静态给出的
 * 闭集轴（审批档 = 安全轴，fail-closed 需要显式初始态），它的初始值与取值域同批写、同批审。
 */
export type AgentEngineComposerRuntimeDomainInitialValue = Extract<
  AgentEngineComposerControlInitialValue,
  { kind: 'engine-default' }
>

/** 失效条件闭集；与 main 的 `EngineComposerControlInactiveCondition` 同批修改。 */
export type AgentEngineComposerControlInactiveCondition = 'goal-mode'

/**
 * 这一格在什么条件下**失效**（引擎本轮压根不读它）。
 *
 * 判决（第四轮 ④）：claude 的 `permissionMode` 一格同时承载目标模式与审批档，goalMode 为真时
 * 审批档必然到不了 SDK；codex 的目标模式只降沙箱、审批档照常生效。同一标签两家行为不同，因此
 * 互斥关系由**引擎声明**，渲染层机械渲染成禁用 + 原因，不许在渲染层写 `if (engineId === …)`。
 */
export interface AgentEngineComposerControlInactiveDeclaration {
  when: AgentEngineComposerControlInactiveCondition
  reason: AgentEngineLocalizedText
}

interface AgentEngineComposerControlBase {
  id: AgentEngineComposerControlId
  label: AgentEngineLocalizedText
  hint: AgentEngineLocalizedText
}

export interface AgentEngineComposerModelCatalogControl extends AgentEngineComposerControlBase {
  kind: 'model-catalog'
  /**
   * 初始态（必填，第五轮 ⑥ 补齐的第七例）。
   *
   * 模型轴与推理档 / 语气档是同一条判据：两家引擎各有一份自己的模型配置
   * （`~/.codex/config.toml` 的 `model`、`~/.claude/settings.json` 的 `model` 与 CLI 的 `/model`），
   * 所以「用户一格都没碰」必须翻译成**整格不发**，而不是 Velar 从目录里挑一条发出去。
   *
   * 类型收窄到 {@link AgentEngineComposerRuntimeDomainInitialValue}（第七轮 ①）：取值域是引擎
   * 运行时自报的，`explicit` 在这里表达不出一个能一直成立的初始值。
   */
  initial: AgentEngineComposerRuntimeDomainInitialValue
}

export interface AgentEngineComposerReasoningTierControl extends AgentEngineComposerControlBase {
  kind: 'reasoning-tier'
  /**
   * 初始态（必填，取值域运行时上报 ⇒ 只许 `engine-default`）。
   *
   * **模型自报的 `defaultReasoningEffort` 不是这一格**：那是「这个模型通常跑哪档」的展示提示。
   * 上一版拿它当草稿为空时的回落值发出去，把用户 `config.toml` 里的推理档静默顶掉了。
   */
  initial: AgentEngineComposerRuntimeDomainInitialValue
}

export interface AgentEngineComposerChoiceControl extends AgentEngineComposerControlBase {
  kind: 'choice'
  /**
   * 显式取值域。**不含**「跟随引擎设置」那一档——它由 `initial` 的 `engine-default` 形态派生，
   * 取值恒为 {@link AGENT_ENGINE_DEFAULT_CONTROL_VALUE}。
   */
  options: readonly AgentEngineComposerControlOption[]
  /** 初始态（必填，见 {@link AgentEngineComposerControlInitialValue}）。 */
  initial: AgentEngineComposerControlInitialValue
  /** 什么时候失效（必填，`null` = 一直有效；新增闭集控件必须当场表态）。 */
  inactiveWhen: Nullable<AgentEngineComposerControlInactiveDeclaration>
  /**
   * 这一格是否逐模型（与 main 的 `EngineComposerChoiceControl.modelScoped` 同批修改）。
   *
   * 为真时问不到模型目录就整格不渲染：不知道跑哪个模型却渲染一个可能被引擎静默忽略的档，
   * 与「界面显示已选、实际没生效」是同一个缺陷。
   */
  modelScoped: boolean
}

export type AgentEngineComposerControlDeclaration =
  | AgentEngineComposerModelCatalogControl
  | AgentEngineComposerReasoningTierControl
  | AgentEngineComposerChoiceControl

/** 目标模式的原生机制标签；与 main 的 `EngineGoalModeMechanism` 同批修改。 */
export type AgentEngineGoalModeMechanism = 'permission-mode-plan' | 'thread-goal'

export interface AgentEngineGoalModeDeclaration {
  mechanism: AgentEngineGoalModeMechanism
  /**
   * 开关在输入区显示的名字与说明，**描述引擎真跑的那件事**（两家本轮都是只读）。
   *
   * 渲染层必须渲染这两格：上一版声明到了 renderer 就被丢掉，输入区显示 Velar 的「目标模式：
   * 模型会持续推进，直到目标完成」——与引擎实际收到的「本轮只读」语义正好相反。
   */
  label: AgentEngineLocalizedText
  hint: AgentEngineLocalizedText
}

/**
 * 引擎输入区能力声明（静态、同步、无副作用）。
 *
 * 只声明「支持什么」。Velar 专属控件（运行档 / 思考深度 / 纯聊天 / 提示词特性 / 技能 / 手工测试）
 * 在引擎会话里一律隐藏，那条判断在 renderer 装配层写一次，不在这里逐引擎列否决清单。
 */
export interface AgentEngineComposerCapabilities {
  engineId: AgentEngineId
  engineName: string
  controls: readonly AgentEngineComposerControlDeclaration[]
  goalMode: Nullable<AgentEngineGoalModeDeclaration>
}

export interface AgentEngineReasoningEffortOption {
  value: string
  label: string
  description: Nullable<string>
}

export interface AgentEngineModelOption {
  value: string
  label: string
  description: Nullable<string>
  isDefault: boolean
  reasoningEfforts: readonly AgentEngineReasoningEffortOption[]
  defaultReasoningEffort: Nullable<string>
  /**
   * 这个模型**不支持**的闭集控件位（逐模型能力，不是逐引擎）。
   *
   * Codex 的 `model/list` 就是逐模型给 `supportsPersonality` 的：渲染层必须据此隐藏那一格，
   * 否则会在一个引擎读不到的控件上显示「已选」。缺席即按引擎级声明放行。
   */
  unsupportedControlIds: readonly AgentEngineComposerControlId[]
}

/**
 * 运行态模型目录。
 *
 * `available: false` = 这次没问到（未登录 / CLI 起不来 / 协议不给）。渲染层此时整格不显示模型与
 * 推理档，**不得**回落到一份本地型号表——那会显示引擎其实没有的型号。
 */
export interface AgentEngineModelCatalog {
  engineId: AgentEngineId
  available: boolean
  /**
   * 问不到的原因，**多语**（第五轮 ③）。
   *
   * 判据：这一格现在**是用户可见文案**——模型菜单里那行禁用诊断的正文就是它。类型还是 `string`
   * 时 renderer 把 main 的成品中文原样交给组件库（`buildModelCatalogNotice`），en-US 界面里必然
   * 出中文；而这一批的主线恰恰是「main 不许把成品单语文案塞给 renderer」，就绪卡与确认卡都已
   * 收口，这一格是同一批新开的第三条路。改成多语记录后，再往里塞单语字符串就是编译红。
   *
   * 引擎 / CLI 自己回报的原文两语写同一份（Velar 不代它翻译）；**本地 IPC 失败与 Velar 自己的
   * 诊断不属于这一类**——那些走 renderer 的 i18n 键，别塞进这一格（那正是被删掉的那次误用）。
   */
  reason: Nullable<AgentEngineLocalizedText>
  models: readonly AgentEngineModelOption[]
}

export interface AgentEngineComposerCapabilitiesRequest {
  engineId: AgentEngineId
}

export interface AgentEngineListModelsRequest {
  engineId: AgentEngineId
  /** 绕过缓存重新问一次（用户点「重试」时）。 */
  refresh?: boolean
}

/**
 * 一轮的引擎侧覆盖项（输入区控件产生）。
 *
 * 全部是引擎自报的原样值，renderer 不做归一、不做闭集校验——校验在 main 的方言里（它才知道
 * 自己那格是不是闭集）。
 */
export interface AgentEngineTurnOverrides {
  model?: string
  reasoningEffort?: string
  personality?: string
  /**
   * 审批档 = Velar 沙箱轴的两档（`default` 弹原生确认卡 / `unattended` 不问即不批）。
   *
   * 与 main 的 `EngineSandboxProfileId` 同批修改。危险档（claude 的 bypassPermissions、
   * codex 的 danger-full-access）**不在**取值域里——安全铁律，不是默认值选择。
   */
  approvalProfile?: 'default' | 'unattended'
  goalMode?: boolean
  goalObjective?: string
}
