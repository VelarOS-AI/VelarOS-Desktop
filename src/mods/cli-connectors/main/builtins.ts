import type { CliConnectorDefinition } from './contracts'

/** GitHub CLI（gh）。 */
const GITHUB_CLI_CONNECTOR: CliConnectorDefinition = {
  id: 'github',
  name: 'GitHub CLI',
  executable: 'gh',
  toolName: 'cli.github:run',
  capabilities: ['repo', 'pr', 'issue', 'ci'],
  description:
    '通过结构化 argv 调用 GitHub CLI。参数以字符串数组传入（不含可执行文件名），例如 ["pr", "list", "--json", "number,title"]。若 gh 未安装或未登录，工具会返回安装/鉴权引导，请据此协助用户补齐后重试。',
  probe: {
    versionArgs: ['--version'],
    authArgs: ['auth', 'status'],
    timeoutMs: 10_000,
  },
  setup: {
    install: {
      title: '安装 GitHub CLI',
      description: '安装 gh 可执行文件后重试原始请求。按当前操作系统选择命令。',
      commands: [
        { label: 'macOS（Homebrew）', command: 'brew install gh', platforms: ['darwin'] },
        {
          label: 'Windows（winget）',
          command: 'winget install --id GitHub.cli',
          platforms: ['win32'],
        },
        { label: 'Linux（参见文档）', command: 'see documentationUrl', platforms: ['linux'] },
      ],
      documentationUrl: 'https://cli.github.com/manual/installation',
      nextSteps: ['安装完成后，如仍需鉴权则运行 gh auth login。'],
    },
    auth: {
      title: '登录 GitHub CLI',
      description: '启动 GitHub CLI 登录流程，按浏览器或 device-code 提示完成后重试原始请求。',
      commands: [{ label: '交互式登录', command: 'gh auth login' }],
      documentationUrl: 'https://cli.github.com/manual/gh_auth_login',
      nextSteps: ['登录时选择正确的 GitHub host 和账号。'],
    },
  },
}

/** Lark / 飞书 CLI（lark-cli）。 */
const LARK_CLI_CONNECTOR: CliConnectorDefinition = {
  id: 'lark',
  name: 'Lark CLI',
  executable: 'lark-cli',
  toolName: 'cli.lark:run',
  capabilities: ['im', 'docs', 'calendar', 'approval'],
  description:
    '通过官方 lark-cli 调用飞书/Lark，输出默认 JSON。参数以字符串数组传入，例如 ["calendar", "+agenda"]、["contact", "+search-user", "--query", "John"]，或通用 API：["api", "GET", "/open-apis/calendar/v4/calendars"]（写操作用 ["api", "POST", "<path>", "--data", "<json>"]）。常用标志：--params/--data 传 JSON、--jq 过滤、--format json|table|csv、--page-all 翻页、--dry-run 只打印请求。若未安装或未鉴权，工具会返回安装/鉴权引导；CLI 打印授权链接时转交用户。',
  probe: {
    versionArgs: ['--version'],
    authArgs: ['auth', 'status'],
    timeoutMs: 10_000,
  },
  setup: {
    install: {
      title: '安装 Lark CLI',
      description: '安装官方 lark-cli 可执行文件后重试原始请求。',
      commands: [{ label: 'npm 安装', command: 'npx @larksuite/cli@latest install' }],
      documentationUrl: 'https://github.com/larksuite/cli',
      nextSteps: ['安装完成后运行 lark-cli --version 验证。', '如仍需鉴权，执行下方鉴权引导命令。'],
    },
    auth: {
      title: '鉴权 Lark CLI',
      description: '配置飞书/Lark 应用凭据并启动登录流程。CLI 打印授权 URL 时，把链接转交用户。',
      commands: [
        { label: '配置应用凭据', command: 'lark-cli config init --new' },
        { label: '推荐登录方式', command: 'lark-cli auth login --recommend' },
        { label: '验证鉴权', command: 'lark-cli auth status' },
      ],
      documentationUrl: 'https://github.com/larksuite/cli',
      nextSteps: [
        'lark-cli 打印授权 URL 时请用户完成浏览器授权。',
        'auth status 成功后重试原始请求。',
      ],
    },
  },
}

/** Gmail / Google Workspace CLI（gogcli 的 gog 命令）。 */
const GMAIL_CLI_CONNECTOR: CliConnectorDefinition = {
  id: 'gmail',
  name: 'Gmail CLI',
  executable: 'gog',
  toolName: 'cli.gmail:run',
  capabilities: ['mail', 'calendar', 'drive'],
  defaultArgs: ['--json', '--wrap-untrusted'],
  description:
    '通过 gogcli（gog 命令）调用 Gmail 及 Google Workspace。参数接在全局默认参数之后，通常以 gmail 开头，例如 ["gmail", "search", "newer_than:7d"]。若未安装或未鉴权，工具会返回安装/鉴权引导。',
  probe: {
    versionArgs: ['--version'],
    authArgs: ['auth', 'doctor', '--check', '--no-input'],
    timeoutMs: 10_000,
  },
  setup: {
    install: {
      title: '安装 gogcli（Gmail）',
      description: '安装提供 gog 命令的 gogcli。',
      commands: [
        {
          label: 'macOS / Linux（Homebrew）',
          command: 'brew install openclaw/tap/gogcli',
          platforms: ['darwin', 'linux'],
        },
      ],
      documentationUrl: 'https://github.com/openclaw/gogcli/blob/main/docs/install.md',
      nextSteps: [
        '安装完成后运行 gog --version。',
        '无 Homebrew 时从 gogcli releases 下载对应平台归档。',
      ],
    },
    auth: {
      title: '鉴权 Gmail（gogcli）',
      description: '为 Gmail 授权一个 Google 账号。gogcli 需要先提供 Desktop OAuth client JSON。',
      commands: [
        {
          label: '存入 OAuth desktop client',
          command: 'gog auth credentials ~/Downloads/client_secret_....json',
        },
        { label: '授权 Gmail 账号', command: 'gog auth add you@gmail.com --services gmail' },
        { label: '验证鉴权', command: 'gog auth doctor --check --no-input' },
      ],
      documentationUrl: 'https://github.com/openclaw/gogcli/blob/main/docs/quickstart.md',
      nextSteps: [
        '用户若无 Desktop OAuth client，协助其创建或下载。',
        '多账号时用 --account 或 GOG_ACCOUNT 指定。',
      ],
    },
  },
}

/** CLI Connectors Mod 的默认外部连接器；不属于 Host 或 Agent Engines。 */
export const DEFAULT_CLI_CONNECTORS: CliConnectorDefinition[] = [
  GITHUB_CLI_CONNECTOR,
  LARK_CLI_CONNECTOR,
  GMAIL_CLI_CONNECTOR,
]
