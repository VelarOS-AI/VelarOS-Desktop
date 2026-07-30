/**
 * 域：两个外部 agent 引擎的**声明式描述符**（纯数据 + 一个按 id 查表的出口）。
 *
 * ## 为什么全部是数据
 * Claude Code 与 Codex 的命令行旗标漂移很快。把调用模板、续跑模板、沙箱档全部落在这里，
 * 漂移时改的是**声明**不是代码；方言适配器与 driver 一行都不用动。
 *
 * ## 实现日必做的一件事
 * 本表锁的是**形态**（哪几格、各格什么语义），不是逐字锁旗标。接入实装那一批必须用
 * `claude --help` / `codex --help` 与两家官方文档逐条核实旗标拼写，核实结果直接改这里。
 * 最需要核实的两格：codex 的审批策略旗标名、claude 的 headless 输出格式旗标组合。
 *
 * ## 安全铁律在本文件的落点
 * 危险旗标（`--dangerously-skip-permissions` / `--dangerously-bypass-approvals-and-sandbox`）
 * **不出现在任何一档**，包括 unattended。unattended 的语义是「不弹卡就拒绝」，不是「一律放行」。
 * 凭据同理：两份描述符里没有任何 env/token 字段，引擎用用户自己的登录态。
 *
 * `pi` 只占 {@link EngineId} 的枚举位，本表**刻意不给它描述符**——查表会走 NOT_FOUND，
 * 那正是「留口不实现」的机械表达。
 */
import { AppError } from '@velaros-ai/core/error'

import {
  ENGINE_SESSION_ID_PLACEHOLDER,
  ENGINE_WORKSPACE_ROOT_PLACEHOLDER,
  type EngineDescriptor,
  type EngineId,
} from './types'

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
    setup: {
      install: {
        title: '安装 Claude Code',
        description: '安装 claude 可执行文件后重试。安装完成后需要先完成一次登录。',
        commands: [{ label: 'npm 全局安装', command: 'npm install -g @anthropic-ai/claude-code' }],
        documentationUrl: 'https://code.claude.com/docs/en/overview',
        nextSteps: ['安装完成后运行 claude --version 验证。', '首次使用前按下方登录引导完成授权。'],
      },
      auth: {
        title: '登录 Claude Code',
        description:
          '在终端交互式运行 claude 会打开浏览器完成 OAuth 授权；也可以改用 API Key 环境变量。凭据全程由 CLI 自己保管，VelarOS 不读取、不存储、不注入。',
        commands: [{ label: '交互式登录（浏览器 OAuth）', command: 'claude' }],
        documentationUrl: 'https://code.claude.com/docs/en/overview',
        nextSteps: [
          '登录后回到 VelarOS 重试原始请求。',
          '用 API Key 的用户请自行在 shell 配置 ANTHROPIC_API_KEY，不要把它交给 VelarOS。',
        ],
      },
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
    setup: {
      install: {
        title: '安装 Codex',
        description: '安装 codex 可执行文件后重试。安装完成后需要先完成一次登录。',
        commands: [
          { label: 'npm 全局安装', command: 'npm install -g @openai/codex' },
          { label: 'macOS（Homebrew）', command: 'brew install codex', platforms: ['darwin'] },
        ],
        documentationUrl: 'https://github.com/openai/codex',
        nextSteps: ['安装完成后运行 codex --version 验证。', '首次使用前按下方登录引导完成授权。'],
      },
      auth: {
        title: '登录 Codex',
        description:
          '运行 codex login 走 ChatGPT 账号授权。凭据全程由 CLI 自己保管，VelarOS 不读取、不存储、不注入。',
        commands: [
          { label: '交互式登录', command: 'codex login' },
          { label: '验证登录态', command: 'codex login status' },
        ],
        documentationUrl: 'https://github.com/openai/codex',
        nextSteps: ['login status 显示已登录后回到 VelarOS 重试原始请求。'],
      },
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
  sessionHome: '.codex/sessions',
}

/** 已实装的引擎描述符。新接一个引擎在此追加即可，链路零改动。 */
export const ENGINE_DESCRIPTORS: readonly EngineDescriptor[] = [CLAUDE_CODE_ENGINE, CODEX_ENGINE]

const descriptorsById = new Map<EngineId, EngineDescriptor>(
  ENGINE_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor])
)

/** 按 id 取描述符；未实装的引擎（pi）走 NOT_FOUND，不给静默兜底。 */
export function getEngineDescriptor(id: EngineId): EngineDescriptor {
  const descriptor = descriptorsById.get(id)
  if (!descriptor)
    throw new AppError('NOT_FOUND', `未注册的外部 agent 引擎：${id}`, undefined, { engineId: id })
  return descriptor
}

/** 该引擎是否已实装（UI 的引擎选择器据此过滤，不靠 try/catch 试探）。 */
export function isImplementedEngineId(id: EngineId): boolean {
  return descriptorsById.has(id)
}
