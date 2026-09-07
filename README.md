# VelarOS

VelarOS 是属于个人的 AI 操作系统，也是围绕 VelarOS Kernel 生长的 AI 应用生态。Kernel 为不同
AI 应用提供可复用的执行、能力、记忆、权限、上下文、状态与 API 根基；VelarOS Desktop 是基于
这套内核构建的首款真实产品、桌面 Shell、内核验证产品和 reference product。

启动时 Desktop 会按 `VELAROS_MARKET=auto|cn|global` 读取官网发布的 Ed25519 签名路由清单，并将 Cloud 账户事实源绑定到清单中的 `dataSourceId`；显式的 `VELAROS_WEBSITE_URL` / `VELAROS_CLOUD_URL` 仍用于开发和受控部署覆盖。Cloud 在线验证成功后会保存签名离线租约，断网执行只能在服务器签发的活跃额度与硬过期时间内继续，不能由本机延长。

## 文档入口

- 文档中心：[docs/readme.md](./docs/readme.md)
- 产品说明：[docs/product.md](./docs/product.md)
- Kernel 与生态路线：[docs/kernel-evolution-plan.md](./docs/kernel-evolution-plan.md)
- 当前架构：[docs/architecture-map.md](./docs/architecture-map.md)
- 模块索引：[docs/modules/readme.md](./docs/modules/readme.md)
- 存储基线与迁移：[docs/storage-schema.md](./docs/storage-schema.md)
- 工程规范：[docs/engineering.md](./docs/engineering.md)
- 问题与踩坑：[docs/gotchas.md](./docs/gotchas.md)

开始改代码前，至少先读：

1. [docs/product.md](./docs/product.md)
2. [docs/architecture-map.md](./docs/architecture-map.md)
3. [docs/modules/readme.md](./docs/modules/readme.md)
4. [docs/rules.md](./docs/rules.md)
5. 按改动范围继续读对应规则或专题文档

## 技术栈

- 桌面产品：Electron 41、electron-vite
- 前端：React 19、TypeScript 5、React Router
- UI：Radix UI、CSS Modules、Tailwind CSS 4、Phosphor Icons
- 状态与工具：ahooks、zod、clsx、class-variance-authority
- AI / Agent：Vercel AI SDK、OpenAI / Anthropic / Google provider SDK
- 本地存储：better-sqlite3、electron-store、LanceDB、Apache Arrow

## 目录概览

- `packages`: VelarOS Kernel、Agent/模型运行时与可复用能力包
- `src/main`: Electron 主进程宿主、服务 façade、domain、tools、存储
- `src/preload`: Electron preload 与 IPC 暴露
- `src/renderer`: 首款 Desktop 产品的页面、组件、hooks、配置
- `src/shared`: 跨端共享类型、常量、纯工具
- `docs`: 产品、架构、规范与问题复盘

## CLI 入口

Platform 的运维 CLI 由 `@velaros-ai/cli` 提供，入口为 `velaros`；独立终端产品
[VelarOS Terminal](https://github.com/VelarOS-AI/VelarOS-Terminal) 使用 `velar`：

```bash
velaros help
velaros agent manifest --json
velaros agent status --workspace-root . --json
velar --project-root /path/to/project
velar status --json
```

`velaros agent` 只读取 `.velaros/agent-runs` 任务制品；`velar` 启动 Terminal TUI，并保留确定性的
无头与管理命令。Project、System、Browser、Office 与 Memory 的模型工具不复制成 Platform CLI
命名空间。Desktop 仅在开发流程中依赖 CLI，不把它打入正式应用运行时。

## WebStorm Tailwind 进程风暴

如果 WebStorm 反复创建 `tailwindcss-language-server` / `oxide-helper.js`，先看 [docs/webstorm-tailwind-process-storm.md](./docs/webstorm-tailwind-process-storm.md)。

快速止血：

```bash
bun run scripts:run cleanup:tailwind
bun run scripts:run watch:tailwind
```

WebStorm 里优先把 Tailwind 入口显式配置为 `src/renderer/src/index.css`，避免自动检测把多个 `.module.css` 当作 Tailwind project。

## 包管理器

### Windows 命令执行环境

Windows 命令环境按 **Git Bash → PowerShell 7 → Windows PowerShell → CMD** 的顺序检测并验证。
应用使用当前可用的 Shell，并推荐安装 [Git for Windows（包含 Git Bash）](https://git-scm.com/download/win)。
实际 Shell 会进入 Agent 的运行时提示；命令生成和执行应使用同一种语法。

Git Bash 支持系统安装、当前用户安装及 PATH 中的安装。自定义位置可通过
`VELAROS_GIT_BASH` 指向 `bin/bash.exe` 或 `usr/bin/bash.exe`。安装工具后刷新执行环境，
应用会重读 Windows 环境并更新已打开会话使用的运行时信息。

命令以非交互 Shell 执行，使用 UTF-8 环境与流式输出解码。需要交互输入的终端程序应在独立
终端中运行。原生工具的输出编码由工具本身决定，使用这类工具时应启用它提供的 UTF-8 选项。

### 开发依赖

本项目明确使用 `Bun`。

- 安装依赖：`bun install`
- 启动开发环境：`bun run dev`
- 构建：`bun run build`
- 类型检查：`bun run typecheck`
- 完整检查：`bun run check`
- 查询命令用途：`bun run scripts:help`
- 运行低频完整命令：`bun run scripts:run <script-name>`
- 格式化：`bun run format`

不要使用 `npm`、`pnpm` 或 `yarn` 作为日常开发入口。

## 常用命令

```bash
bun install
bun run dev
bun run typecheck
bun run scripts:help
bun run check
```

`bun run check` 只依赖当前 Desktop checkout 与 `bun install` 安装的正式包，不要求
相邻的 `../VelarOS-Platform` 源码仓存在。跨仓集成门禁必须通过显式的
`scripts:run check:integration:*` 命令执行。

## 开发约定

- 前端实现先看 [docs/renderer-rules.md](./docs/renderer-rules.md)
- 服务层、IPC、存储和工具链路先看 [docs/service-rules.md](./docs/service-rules.md)
- 不要只看 README 就直接改结构，实际规则以 `docs/` 下文档为准
