# VelarOS

VelarOS 是一个以日常任务、Workbench 和浏览器三个主要工作空间组织执行的桌面 Agent 产品。仓库同时沉淀可复用的 Agent Runtime、模型、工具、浏览器、记忆与 Workspace packages，但当前产品事实以 Desktop 为准。

启动时 Desktop 会按 `VELAROS_MARKET=auto|cn|global` 读取官网发布的 Ed25519 签名路由清单，并将 Cloud 账户事实源绑定到清单中的 `dataSourceId`；显式的 `VELAROS_WEBSITE_URL` / `VELAROS_CLOUD_URL` 仍用于开发和受控部署覆盖。Cloud 在线验证成功后会保存签名离线租约，断网执行只能在服务器签发的活跃额度与硬过期时间内继续，不能由本机延长。

## 文档入口

- 文档中心：[docs/readme.md](./docs/readme.md)
- 产品说明：[docs/product.md](./docs/product.md)
- 发展历史：[docs/history.md](./docs/history.md)
- 当前架构：[docs/architecture-map.md](./docs/architecture-map.md)
- 模块索引：[docs/modules/readme.md](./docs/modules/readme.md)
- 存储基线与迁移：[docs/storage-schema.md](./docs/storage-schema.md)
- 工程规范：[docs/engineering.md](./docs/engineering.md)
- 问题与踩坑：[docs/gotchas.md](./docs/gotchas.md)
- 历史档案：[docs/archive/readme.md](./docs/archive/readme.md)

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

- `src/main`: 主进程内核、服务 façade、domain、tools、存储
- `src/preload`: Electron preload 与 IPC 暴露
- `src/renderer`: 桌面验证产品的页面、组件、hooks、配置
- `src/shared`: 跨端共享类型、常量、纯工具
- `docs`: 产品、架构、历史、规范、问题复盘与历史档案

## CLI 入口

正式命令行门面由 `@velaros/cli` 提供，入口为 `velaros`。它统一路由：

```bash
velaros help
velaros workspace help
velaros system tools list
velaros browser tools list
velaros office tools list
velaros memory tools list
velaros agent manifest --json
velaros agent status --workspace-root . --json
```

各工具包也保留自己的包级 CLI，例如 `velaros-system`、`velaros-browser`、`velaros-office` 和 `velaros-memory`。Agent 观测能力通过 `velaros agent ...` 使用；旧的 Agent / dev-workbench 脚本入口不再保留。

## WebStorm Tailwind 进程风暴

如果 WebStorm 反复创建 `tailwindcss-language-server` / `oxide-helper.js`，先看 [docs/webstorm-tailwind-process-storm.md](./docs/webstorm-tailwind-process-storm.md)。

快速止血：

```bash
bun run scripts:run cleanup:tailwind
bun run scripts:run watch:tailwind
```

WebStorm 里优先把 Tailwind 入口显式配置为 `src/renderer/src/index.css`，避免自动检测把多个 `.module.css` 当作 Tailwind project。

## 包管理器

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

## 开发约定

- 前端实现先看 [docs/renderer-rules.md](./docs/renderer-rules.md)
- 服务层、IPC、存储和工具链路先看 [docs/service-rules.md](./docs/service-rules.md)
- 不要只看 README 就直接改结构，实际规则以 `docs/` 下文档为准
