/**
 * 域：两个外部 agent 引擎的**声明式描述符**（纯数据 + 一个按 id 查表的出口）。
 *
 * ## 为什么全部是数据
 * Claude Code 与 Codex 的命令行旗标漂移很快。把调用模板、续跑模板、沙箱档全部落在这里，
 * 漂移时改的是**声明**不是代码；方言适配器与 driver 一行都不用动。
 *
 * ## 旗标与协议核实状态（2026-08，已核实一轮，核实方式写在这里以便下次复核）
 *  - **codex**：`codex app-server generate-json-schema` 生成的真协议（codex-cli 0.146.0）逐字核过
 *    `thread/start` / `turn/start` / `model/list` / `thread/goal/set` 的字段名与取值域。
 *    结论两条：① 审批策略字段是 `approvalPolicy`（取值 `untrusted|on-request|never`）、沙箱是
 *    `sandbox`（thread 级）与 `sandboxPolicy`（turn 级），旗标名无误；② 推理档字段是 `effort`，
 *    且协议明写它是**模型自报的非空字符串**而不是闭集——所以本表不硬编 low/medium/high。
 *  - **claude**：`@anthropic-ai/claude-agent-sdk` 的 `sdk.d.ts` 逐字核过 `Options`：
 *    `permissionMode`（含 `plan`）、`planModeInstructions`、`model`、`effort`、`thinking`、
 *    `Query.supportedModels()`。headless 输出格式旗标组合只在 `jsonl-exec` 兜底路上用，
 *    富档走 SDK 不经它。
 *  - **仍未核实、因此刻意不声明**：codex 的 `config` 自由对象能不能塞 `model_reasoning_effort`
 *    （没实测过就不进声明面，见 code-standard §2.10「剥离后不许继续宣称」的反向：**没接就不许声称**）。
 *
 * ## 安全铁律在本文件的落点
 * 危险旗标（`--dangerously-skip-permissions` / `--dangerously-bypass-approvals-and-sandbox`）
 * **不出现在任何一档**，包括 unattended。unattended 的语义是「不弹卡就拒绝」，不是「一律放行」。
 * 凭据同理：两份描述符里没有任何 env/token 字段，引擎用用户自己的登录态。
 *
 * `pi` 只占 {@link EngineId} 的枚举位，本表**刻意不给它描述符**——查表会走 NOT_FOUND，
 * 那正是「留口不实现」的机械表达。
 */
import { EngineLocalizedAppError } from './engineLocalizedText'
import {
  ENGINE_SESSION_ID_PLACEHOLDER,
  ENGINE_WORKSPACE_ROOT_PLACEHOLDER,
  type EngineComposerControlDeclaration,
  type EngineDescriptor,
  type EngineId,
} from './types'

/**
 * 审批档控件：**取值 id 两家共用（安全轴单源），文案两家各写（原生语义不同）**。
 *
 * 为什么不把两家的原生审批枚举都搬上来：`sandboxProfile` 已经是 Velar 侧**唯一**的安全轴，
 * 两个方言各自把它翻译成自家旗标。再加一格「原生审批策略」就是同一件事两个权威源，而安全轴
 * 分家的后果是「界面显示按需询问、实际跑的是不问」。危险档（claude 的 `bypassPermissions`、
 * codex 的 `danger-full-access`）**不出现在取值域里**——安全铁律，不是默认值选择。
 *
 * 为什么文案不共用一份（第三轮终验：同一标签两家行为相反）：「不询问」这一档在两家的原生语义
 * 不是一件事——codex 那边沙箱仍是工作区可写，工作区内照常落盘、越界才失败；claude 那边是
 * 「不弹卡，未预先批准即拒」（协议声明逐字如此），而本链路一条预批准规则都没配，所以连工作区内
 * 的编辑一起被自动拒。
 *
 * 上一版给两家共用一句「沙箱边界不变，只是不再弹卡」，于是用户在 claude 上按同一个标签得到的是
 * 「一个文件都没改、烧掉一整轮」。共用标签的前提是行为一致；行为不一致就必须分别命名。
 */
const ClaudeApprovalProfileControl: EngineComposerControlDeclaration = {
  id: 'approval',
  kind: 'choice',
  label: { 'zh-CN': '工具审批', 'en-US': 'Tool approval' },
  hint: {
    'zh-CN': 'Claude Code 原生 permissionMode 档',
    'en-US': "Claude Code's native permissionMode",
  },
  options: [
    {
      value: 'default',
      label: { 'zh-CN': '按需询问', 'en-US': 'Ask when needed' },
      description: {
        'zh-CN': '工作区内的编辑自动接受，越权操作弹原生确认卡等你批准（原生 acceptEdits 档）。',
        'en-US':
          'In-workspace edits are auto-accepted; anything beyond raises a native confirmation card (native acceptEdits mode).',
      },
    },
    {
      value: 'unattended',
      label: { 'zh-CN': '不询问：未预批准即拒', 'en-US': 'Never ask: deny unless pre-approved' },
      description: {
        'zh-CN':
          '原生 dontAsk 档：不弹卡，且未被 Claude Code 预先批准的操作一律被拒——包括工作区内的编辑。要让它改文件请用「按需询问」。',
        'en-US':
          'Native dontAsk mode: no cards, and anything Claude Code has not pre-approved is denied — including in-workspace edits. Pick “Ask when needed” if you want it to change files.',
      },
    },
  ],
  // 审批档**没有**「跟随引擎设置」这一档：它是 Velar 自己的安全轴，claude 那边没有一份等价配置
  // 可以 follow，缺席就等于「由方言的沙箱档决定」——那正是上一版「界面上没有开关、默认自动批准
  // 落盘」的形态。fail-closed 要求初始态是显式的。
  initial: { kind: 'explicit', value: 'default' },
  // 这一格曾声明 `inactiveWhen: 'goal-mode'`：目标模式打开时 claude 走 SDK 的 plan 档，
  // `permissionMode` 只有一格，审批档必然到不了 SDK，所以如实声明互斥、界面禁用。互斥的**前提**
  // 已随目标模式拆轴消失（claude 侧没有目标模式的等价机制，`composer.goalMode: null`，plan 档
  // 也没有任何进入路径了）——审批档因此恒定生效。`inactiveWhen` 声明通道本身已随之整体删除
  // （2026-08-06，零生产者的全链管道；下一个有真互斥的控件要用时再加回来）。
  // 审批档是 Velar 自己的沙箱轴，与所选模型无关：问不到模型目录也照常渲染。
  modelScoped: false,
}

const CodexApprovalProfileControl: EngineComposerControlDeclaration = {
  id: 'approval',
  kind: 'choice',
  label: { 'zh-CN': '工具审批', 'en-US': 'Tool approval' },
  hint: {
    'zh-CN': 'Codex 原生 approvalPolicy 档（沙箱始终是工作区可写）',
    'en-US': "Codex's native approvalPolicy (the sandbox stays workspace-write)",
  },
  options: [
    {
      value: 'default',
      label: { 'zh-CN': '按需询问', 'en-US': 'Ask when needed' },
      description: {
        'zh-CN': '越权操作弹原生确认卡等你批准（原生 on-request 档），工作区内可写。',
        'en-US':
          'Out-of-scope actions raise a native confirmation card (native on-request mode); the workspace stays writable.',
      },
    },
    {
      value: 'unattended',
      label: { 'zh-CN': '不询问：越界即失败', 'en-US': 'Never ask: out-of-scope fails' },
      description: {
        'zh-CN':
          '沙箱边界不变（工作区内可写、区外拦），只是不再弹卡；越界操作直接失败，不会被放行。',
        'en-US':
          'The sandbox boundary is unchanged (workspace writable, outside blocked); it just stops asking — out-of-scope actions fail instead of being allowed.',
      },
    },
  ],
  initial: { kind: 'explicit', value: 'default' },
  // codex 的目标模式只映射原生 `thread/goal/set`，沙箱与 `approvalPolicy` 都照常传 →
  // 这一格永远生效。
  modelScoped: false,
}

/**
 * 模型与推理档：两家都必须**运行时**问引擎，声明里不带取值域。
 *
 * Claude 侧权威源 = Agent SDK 的 `Query.supportedModels()`（逐模型给 `supportedEffortLevels`）；
 * Codex 侧 = app-server 的 `model/list`（逐模型给 `supportedReasoningEfforts`，且协议明写
 * 推理档是「模型自报的非空字符串」不是闭集）。手抄型号表当天就会过期。
 *
 * 初始态一律 `engine-default`（本轮整格不发 `model`，引擎读自己那份配置），判据全文见
 * `EngineComposerModelCatalogControl.initial`。两家分开写而不共用一份，与推理档同一个理由：
 * 「引擎自己的模型配置」指的不是同一份东西（`codex` 读 `~/.codex/config.toml` 的 `model`，
 * `claude` 读 `~/.claude/settings.json` 的 `model` 与命令行的 `/model`），共用一句就必然有一家
 * 读到的是假话。
 */
const CodexModelControl: EngineComposerControlDeclaration = {
  id: 'model',
  kind: 'model-catalog',
  label: { 'zh-CN': '模型', 'en-US': 'Model' },
  hint: {
    'zh-CN': '由引擎自己上报的可选模型',
    'en-US': 'Models reported by the engine itself',
  },
  initial: {
    kind: 'engine-default',
    label: { 'zh-CN': '跟随 Codex 设置', 'en-US': "Follow Codex's setting" },
    description: {
      'zh-CN': '本轮不发模型，由 Codex 读它自己的配置（~/.codex/config.toml 的 model）。',
      'en-US': 'Sends no model this turn; Codex reads its own config (model in ~/.codex/config.toml).',
    },
  },
}

const ClaudeModelControl: EngineComposerControlDeclaration = {
  id: 'model',
  kind: 'model-catalog',
  label: { 'zh-CN': '模型', 'en-US': 'Model' },
  hint: {
    'zh-CN': '由引擎自己上报的可选模型',
    'en-US': 'Models reported by the engine itself',
  },
  initial: {
    kind: 'engine-default',
    label: { 'zh-CN': '跟随 Claude Code 设置', 'en-US': "Follow Claude Code's setting" },
    description: {
      'zh-CN':
        '本轮不发模型，由 Claude Code 用它自己的设置（~/.claude/settings.json 的 model，或你在 CLI 里 /model 选的那个）。',
      'en-US':
        'Sends no model this turn; Claude Code uses its own setting (model in ~/.claude/settings.json, or whatever you picked with /model in the CLI).',
    },
  },
}

/**
 * 推理档格：取值域运行时问引擎，**初始态是「跟随引擎自己的配置」**。
 *
 * 判决（第四轮 ②，codex 侧实锤）：上一版草稿为空时回落 `model/list` 自报的
 * `defaultReasoningEffort`，于是每一轮都显式带 `effort:'medium'`，把本机
 * `~/.codex/config.toml` 的 `model_reasoning_effort = "xhigh"` 静默顶掉——两者根本不是同一个值：
 * 协议那一格是**模型缺省**（这个型号通常跑哪档），用户的配置是**引擎缺省**。控件 hint 自述
 * 「不选就跟随引擎自己的缺省」，而唯一会整格不发的那一档**不是初始态**，用户没有任何提示知道
 * 要去点它。
 *
 * 现在初始态就是「跟随引擎设置」，`defaultReasoningEffort` 只剩一个用途：作为**展示提示**
 * 出现在这一档的说明里（「当前模型通常为 medium」），绝不再成为发出去的值。
 *
 * 两家分开写而不共用一份，是因为「引擎自己的配置」在两家指的不是同一份东西：codex 是
 * `~/.codex/config.toml`，claude 是 CLI/SDK 自己的缺省（`ModelInfo` 里没有逐模型缺省档字段）。
 * 共用一句就必然有一家读到的是假话。
 */
const CodexReasoningControl: EngineComposerControlDeclaration = {
  id: 'reasoning',
  kind: 'reasoning-tier',
  label: { 'zh-CN': '推理力度', 'en-US': 'Reasoning effort' },
  hint: {
    'zh-CN': '由所选模型自己上报的推理档',
    'en-US': 'Effort tiers reported by the selected model',
  },
  initial: {
    kind: 'engine-default',
    label: { 'zh-CN': '跟随 Codex 设置', 'en-US': "Follow Codex's setting" },
    description: {
      'zh-CN':
        '本轮不发推理档，由 Codex 读它自己的配置（~/.codex/config.toml 的 model_reasoning_effort）。',
      'en-US':
        'Sends no effort tier this turn; Codex reads its own config (model_reasoning_effort in ~/.codex/config.toml).',
    },
  },
}

const ClaudeReasoningControl: EngineComposerControlDeclaration = {
  id: 'reasoning',
  kind: 'reasoning-tier',
  label: { 'zh-CN': '推理力度', 'en-US': 'Reasoning effort' },
  hint: {
    'zh-CN': '由所选模型自己上报的推理档',
    'en-US': 'Effort tiers reported by the selected model',
  },
  initial: {
    kind: 'engine-default',
    label: { 'zh-CN': '跟随 Claude Code 缺省', 'en-US': "Follow Claude Code's default" },
    description: {
      'zh-CN': '本轮不发推理档，由 Claude Code 用它自己的缺省档。',
      'en-US': 'Sends no effort tier this turn; Claude Code uses its own default.',
    },
  },
}

/** Claude Code（Anthropic）。嵌入正道 = Agent SDK（底下 spawn 本地 CLI，复用用户登录态）。 */
export const CLAUDE_CODE_ENGINE: EngineDescriptor = {
  id: 'claude-code',
  name: 'Claude Code',
  dialect: 'claude-agent-sdk',
  connector: {
    id: 'claude-code',
    name: 'Claude Code',
    executable: 'claude',
    capabilities: ['coding', 'agent', 'mcp'],
    probe: {
      versionArgs: ['--version'],
      // Claude Code 2.1.220 已稳定提供鉴权状态子命令；非零退出即进入登录引导。
      authArgs: ['auth', 'status'],
      timeoutMs: 15_000,
    },
  },
  setup: {
    install: {
      title: { 'zh-CN': '安装 Claude Code', 'en-US': 'Install Claude Code' },
      description: {
        'zh-CN': '安装 claude 可执行文件后重试。安装完成后需要先完成一次登录。',
        'en-US':
          'Install the claude executable, then try again. A one-time login is required afterwards.',
      },
      commands: [
        {
          label: { 'zh-CN': 'npm 全局安装', 'en-US': 'Install globally with npm' },
          command: 'npm install -g @anthropic-ai/claude-code',
        },
      ],
      documentationUrl: 'https://code.claude.com/docs/en/overview',
      nextSteps: [
        {
          'zh-CN': '安装完成后运行 claude --version 验证。',
          'en-US': 'Run claude --version to verify the install.',
        },
        {
          'zh-CN': '首次使用前按下方登录引导完成授权。',
          'en-US': 'Complete the login guidance below before the first run.',
        },
      ],
    },
    auth: {
      title: { 'zh-CN': '登录 Claude Code', 'en-US': 'Sign in to Claude Code' },
      description: {
        'zh-CN':
          '在终端交互式运行 claude 会打开浏览器完成 OAuth 授权；也可以改用 API Key 环境变量。凭据全程由 CLI 自己保管，VelarOS 不读取、不存储、不注入。',
        'en-US':
          'Running claude interactively opens a browser for OAuth; an API key environment variable works too. Credentials stay with the CLI — VelarOS never reads, stores or injects them.',
      },
      commands: [
        {
          label: {
            'zh-CN': '交互式登录（浏览器 OAuth）',
            'en-US': 'Interactive login (browser OAuth)',
          },
          command: 'claude',
        },
      ],
      documentationUrl: 'https://code.claude.com/docs/en/overview',
      nextSteps: [
        {
          'zh-CN': '登录后回到 VelarOS 重试原始请求。',
          'en-US': 'Come back to VelarOS and retry the original request once signed in.',
        },
        {
          'zh-CN': '用 API Key 的用户请自行在 shell 配置 ANTHROPIC_API_KEY，不要把它交给 VelarOS。',
          'en-US':
            'If you use an API key, export ANTHROPIC_API_KEY in your own shell — do not hand it to VelarOS.',
        },
      ],
    },
  },
  invocation: {
    // Agent SDK 自己负责 spawn 本地 CLI，宿主不需要额外的传输启动参数。
    dialectArgs: [],
    turnArgs: ['-p', '--output-format', 'stream-json', '--include-partial-messages'],
    resumeArgs: ['--resume', ENGINE_SESSION_ID_PLACEHOLDER],
  },
  sandboxProfiles: {
    default: ['--permission-mode', 'acceptEdits', '--add-dir', ENGINE_WORKSPACE_ROOT_PLACEHOLDER],
    // 与 default 同档**是刻意的**：Claude Code 侧「无人值守」的差别不在旗标，而在审批回调——
    // 有人值守时 canUseTool 弹原生确认卡，无人值守时它直接拒。用旗标去表达这个差别，
    // 唯一可选的就是危险旗标，而那是安全铁律禁止的。
    unattended: ['--permission-mode', 'acceptEdits', '--add-dir', ENGINE_WORKSPACE_ROOT_PLACEHOLDER],
  },
  capabilities: {
    streaming: true,
    toolEvents: true,
    approvalCallback: true,
    resume: true,
    mcpConsumer: true,
    costReport: true,
  },
  composer: {
    controls: [ClaudeModelControl, ClaudeReasoningControl, ClaudeApprovalProfileControl],
    /**
     * 目标模式在 Claude Code 上**没有等价机制**，因此整格不提供（2026-08-06 判决）。
     *
     * 曾经这一格映射 `permissionMode: 'plan'`，label 也如实写着「方案模式（只读）」——问题不在
     * 文案，在**概念**：用户在 composer 里看到的是同一个「目标模式」开关，本机引擎打开它 = AI
     * 咬住目标一路改文件直到达成，claude 打开它 = AI 一个文件都不许改。同一个开关换个引擎行为
     * 反过来。而「先出方案不落盘」正是 Velar 已判死降的方案模式概念，把它绑在目标模式的名字上
     * 等于让一个正在废除的概念借另一个概念的壳活着。
     *
     * 中立布尔的前提是各家机制语义等价；这里不等价，所以 claude 侧如实声明 `null`（整格隐藏，
     * 不给一个按了行为相反的开关），codex 侧只留原生 `thread/goal/set`（不降沙箱）。
     * SDK 侧对应删除：`resolvePermissionMode` 的 plan 分支与 `planModeInstructions`。
     */
    goalMode: null,
  },
  sessionHome: '.claude/projects',
}

/** Codex（OpenAI）。嵌入正道 = `codex app-server`（stdio JSON-RPC，IDE 扩展同款通道）。 */
export const CODEX_ENGINE: EngineDescriptor = {
  id: 'codex',
  name: 'Codex',
  dialect: 'codex-app-server',
  connector: {
    id: 'codex',
    name: 'Codex',
    executable: 'codex',
    capabilities: ['coding', 'agent', 'mcp'],
    probe: {
      versionArgs: ['--version'],
      // Codex 有稳定的鉴权状态子命令，直接当 authArgs 用。
      authArgs: ['login', 'status'],
      timeoutMs: 15_000,
    },
  },
  setup: {
    install: {
      title: { 'zh-CN': '安装 Codex', 'en-US': 'Install Codex' },
      description: {
        'zh-CN': '安装 codex 可执行文件后重试。安装完成后需要先完成一次登录。',
        'en-US':
          'Install the codex executable, then try again. A one-time login is required afterwards.',
      },
      commands: [
        {
          label: { 'zh-CN': 'npm 全局安装', 'en-US': 'Install globally with npm' },
          command: 'npm install -g @openai/codex',
        },
        {
          label: { 'zh-CN': 'macOS（Homebrew）', 'en-US': 'macOS (Homebrew)' },
          command: 'brew install codex',
          platforms: ['darwin'],
        },
      ],
      documentationUrl: 'https://github.com/openai/codex',
      nextSteps: [
        {
          'zh-CN': '安装完成后运行 codex --version 验证。',
          'en-US': 'Run codex --version to verify the install.',
        },
        {
          'zh-CN': '首次使用前按下方登录引导完成授权。',
          'en-US': 'Complete the login guidance below before the first run.',
        },
      ],
    },
    auth: {
      title: { 'zh-CN': '登录 Codex', 'en-US': 'Sign in to Codex' },
      description: {
        'zh-CN':
          '运行 codex login 走 ChatGPT 账号授权。凭据全程由 CLI 自己保管，VelarOS 不读取、不存储、不注入。',
        'en-US':
          'Run codex login to authorize with your ChatGPT account. Credentials stay with the CLI — VelarOS never reads, stores or injects them.',
      },
      commands: [
        { label: { 'zh-CN': '交互式登录', 'en-US': 'Interactive login' }, command: 'codex login' },
        {
          label: { 'zh-CN': '验证登录态', 'en-US': 'Check the login state' },
          command: 'codex login status',
        },
      ],
      documentationUrl: 'https://github.com/openai/codex',
      nextSteps: [
        {
          'zh-CN': 'login status 显示已登录后回到 VelarOS 重试原始请求。',
          'en-US':
            'Once login status reports you are signed in, come back to VelarOS and retry the original request.',
        },
      ],
    },
  },
  invocation: {
    // app-server 是一条常驻 stdio JSON-RPC 通道，由 driver 起进程、方言说协议。
    dialectArgs: ['app-server'],
    turnArgs: ['exec', '--json'],
    resumeArgs: ['exec', 'resume', ENGINE_SESSION_ID_PLACEHOLDER, '--json'],
  },
  sandboxProfiles: {
    // 工作区内可写、区外拦；审批策略停在「按需询问」，问的那一下走 Velar 原生确认卡。
    default: ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request'],
    // 无人值守 = **不问就等于不批**：沙箱边界不变，只是把询问关掉，
    // 越界操作因此失败而不是被静默放行。这一档同样不含任何 bypass 旗标。
    unattended: ['--sandbox', 'workspace-write', '--ask-for-approval', 'never'],
  },
  capabilities: {
    streaming: true,
    toolEvents: true,
    approvalCallback: true,
    resume: true,
    mcpConsumer: true,
    // fail-closed：未核实 app-server 是否回报用量之前一律声明「没有」，
    // UI 因此不显示成本面。反过来（先声明有、跑起来是空）会把空面板当成「这轮不要钱」。
    costReport: false,
  },
  composer: {
    controls: [
      CodexModelControl,
      CodexReasoningControl,
      CodexApprovalProfileControl,
      {
        id: 'personality',
        kind: 'choice',
        // app-server 协议闭集（ThreadStartParams.Personality）：none / friendly / pragmatic。
        // 引擎级声明只是上界：`model/list` 逐模型给 `supportsPersonality`，不支持的模型上
        // 这一格由 `EngineModelOption.unsupportedControlIds` 整格剔除。
        label: { 'zh-CN': '语气', 'en-US': 'Personality' },
        hint: { 'zh-CN': 'Codex 原生 personality 档', 'en-US': "Codex's native personality mode" },
        options: [
          // 协议的 `none` 是**显式的「不要人格」**，不是「默认」。
          //
          // 判决（第四轮 ③）：上一版把 `none` 的标签写成「默认 / Default」并当 `defaultValue`，
          // 于是 thread/start、thread/resume、turn/start 三处**每一轮**都显式发
          // `personality:'none'`，用户 `~/.codex/config.toml` 的 `personality = "pragmatic"`
          // 从第一轮起静默失效，界面还显示「语气：默认」。omit（唯一尊重 config 的路径）在取值域里
          // 根本不存在。「默认」这个词在这里读作「跟随引擎自己的设置」，与协议 `none` 是两个意思,
          // 因此文案也分开：这一档如实写「不使用人格」，「跟随设置」那一档由 initial 派生。
          {
            value: 'none',
            label: { 'zh-CN': '不使用人格', 'en-US': 'No personality' },
            description: {
              'zh-CN': '显式发 personality: none——即使你的 config.toml 配了人格也不用它。',
              'en-US':
                'Explicitly sends personality: none — used even when your config.toml sets one.',
            },
          },
          { value: 'friendly', label: { 'zh-CN': '亲和', 'en-US': 'Friendly' } },
          { value: 'pragmatic', label: { 'zh-CN': '务实', 'en-US': 'Pragmatic' } },
        ],
        initial: {
          kind: 'engine-default',
          label: { 'zh-CN': '跟随 Codex 设置', 'en-US': "Follow Codex's setting" },
          description: {
            'zh-CN':
              '本轮不发语气档，由 Codex 读它自己的配置（~/.codex/config.toml 的 personality）。',
            'en-US':
              'Sends no personality this turn; Codex reads its own config (personality in ~/.codex/config.toml).',
          },
        },
        // 逐模型：`model/list` 给 `supportsPersonality`。问不到目录就不知道会跑哪个模型，
        // 此时整格不渲染（fail-closed）——渲染一个引擎可能静默忽略的档正是本批要消灭的形态。
        modelScoped: true,
      },
    ],
    // Codex 的原生目标面 = `thread/goal/set`（线程级 objective + 预算/状态）。
    //
    // 文案曾经带着「只读」，因为方言那时会把本轮 `sandboxPolicy` 降到 `readOnly`。拆轴后沙箱
    // 降级整条删除（见 dialects/codexAppServer.ts 的判词）：目标模式只表达「把这条消息当线程目标
    // 交给引擎推进」，写盘边界由审批档/沙箱档自己那根轴决定，与本机引擎的目标模式语义一致。
    // 也因此这一格必须**不**承诺「不落盘」——`thread/goal/set` 本来就不阻止写盘。
    goalMode: {
      mechanism: 'thread-goal',
      label: { 'zh-CN': '目标模式', 'en-US': 'Goal mode' },
      hint: {
        'zh-CN':
          '把这条消息当线程目标交给 Codex 原生 goal 面推进（thread/goal/set），它会咬住这个目标继续动手直到达成。写盘边界照常由工具审批档决定，与本开关无关；关掉开关会清除线程目标。',
        'en-US':
          "Hands this message to Codex's native goal surface (thread/goal/set) as the thread objective, so it keeps working toward that goal. Write access is still governed by the tool-approval control, not by this switch; turning it off clears the thread goal.",
      },
    },
  },
  sessionHome: '.codex/sessions',
}

/** 已实装的引擎描述符。新接一个引擎在此追加即可，链路零改动。 */
export const ENGINE_DESCRIPTORS: readonly EngineDescriptor[] = [CLAUDE_CODE_ENGINE, CODEX_ENGINE]

const descriptorsById = new Map<EngineId, EngineDescriptor>(
  ENGINE_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor])
)

/**
 * 按 id 取描述符；未实装的引擎（pi）走 NOT_FOUND，不给静默兜底。
 *
 * 抛多语（第五轮 ④）：这一条会经模型目录的 `reason` 与运行终态帧落到界面上，成品中文在
 * en-US 界面里就是那批「英文界面混中文」的一员。
 */
export function getEngineDescriptor(id: EngineId): EngineDescriptor {
  const descriptor = descriptorsById.get(id)
  if (!descriptor)
    throw new EngineLocalizedAppError(
      'NOT_FOUND',
      {
        'zh-CN': `未注册的外部 agent 引擎：${id}`,
        'en-US': `Unregistered external agent engine: ${id}`,
      },
      undefined,
      { engineId: id }
    )
  return descriptor
}

/** 该引擎是否已实装（UI 的引擎选择器据此过滤，不靠 try/catch 试探）。 */
export function isImplementedEngineId(id: EngineId): boolean {
  return descriptorsById.has(id)
}
