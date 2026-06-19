# Package Scripts

> `package.json` 只保留常用命令；完整 root 命令表在
> [`scripts/package-scripts/full-root-scripts.mjs`](../scripts/package-scripts/full-root-scripts.mjs)，命令含义、分类、使用对象集中登记在
> [`scripts/package-scripts/registry.mjs`](../scripts/package-scripts/registry.mjs)。

## 查询入口

```bash
velaros help
velaros quality select --json
velaros agent manifest --json
bun run scripts:help
bun run scripts:help -- --package @velaros/core
bun run scripts:help -- --package packages/core
bun run scripts:help -- --category quality
bun run scripts:help -- --audience ai
bun run scripts:help -- --full
bun run scripts:help -- --json
bun run scripts:help -- --check
bun run scripts:run check:architecture:fix
```

正式机器/人工 CLI 优先使用 `velaros`。`scripts:help` 默认只展示 root `package.json` 里的常用命令和 package 生命周期脚本；`--full` 展示完整 root 命令表。`--json` 给外部 AI / CI 使用，`--check` 用来确认当前展示范围里的命令都有登记说明。

## 日常优先入口

| 需求                         | 命令                                               | 说明                                                                                                       |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 启动桌面开发环境             | `bun run dev`                                      | 日常开发入口。                                                                                             |
| 完整仓库门禁                 | `bun run check`                                    | 发布前或高风险跨层改动再跑。                                                                               |
| 1.0 发布门禁                 | `bun run scripts:run release:1.0`                  | 全仓类型检查、workspace 1.0 preflight、当前差异架构检查和 diff 空白检查。                                  |
| 构建桌面应用                 | `bun run build`                                    | 会先跑完整 `check`，只在打包/发布时使用。                                                                  |
| 使用统一 CLI                 | `velaros help`                                     | `@velaros/cli` 提供的正式命令行门面。                                                                       |
| 查看脚本说明                 | `bun run scripts:help`                             | 默认只看常用命令；加 `-- --full` 查看完整命令表。                                                          |

## 完整命令表

低频、AI、维护、组件库和架构细分命令不再直接放进 root `package.json`，统一通过 `scripts:run` 调用：

| 需求                         | 命令                                               | 说明                                                                                                       |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 自动修复架构样式             | `bun run scripts:run check:architecture:fix`       | AI 改完代码后优先运行，清理确定性的架构和代码样式问题。                                                    |
| 运行 1.0 发布门禁            | `bun run scripts:run release:1.0`                  | 固化 1.0 当前发布口径，避免只跑 workspace 包而漏掉 root typecheck 或 changed arch gate。                   |
| 复验 Agent 工具链            | `bun run scripts:run test:tools:matrix`            | 从 AI 可见工具面、package CLI 安全调用和 host-required 错误码复验工具链。                                  |
| 只查当前差异架构             | `bun run scripts:run check:architecture:changed`   | 类似 eslint 的 changed-files 模式，只覆盖 git diff 和未跟踪文件。                                          |
| 启动自动重启开发环境         | `bun run scripts:run dev:auto`                     | 低频 dev 变体，不挤在 root scripts 里。                                                                    |
| 查看完整 root 命令           | `bun run scripts:help -- --full`                   | 展示 `full-root-scripts.mjs` 的完整命令表。                                                                |

## VelarOS CLI 入口

质量、Agent 和包级工具优先走正式 CLI 门面。旧的 Agent / dev-workbench 脚本入口已经移除，不再作为兼容 runner 暴露：

| 需求                         | 命令                                               | 说明                                                                                                       |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 看当前改动会跑哪些验证       | `velaros quality select --changed`                 | 只做选择分析，不执行测试。                                                                                 |
| 验证当前改动                 | `velaros quality changed`                          | 按 changed files 跑最小质量闭环并输出报告。                                                                |
| 查看最近质量结果             | `velaros quality explain`                          | 给 AI / CI 消费的 Markdown brief。                                                                         |
| 查看 Agent CLI manifest      | `velaros agent manifest --json`                    | 查看内置 Agent CLI 门面的稳定命令清单。                                                                    |
| 查看 Agent 任务状态          | `velaros agent status --workspace-root . --json`   | 读取 workspace 中最近一次任务 artifact。                                                                    |

## Packages 通用脚本

绝大多数 `packages/*/package.json` 里的脚本是固定生命周期，不是日常开发入口：

| 脚本         | 何时使用                       | 说明                                                       |
| ------------ | ------------------------------ | ---------------------------------------------------------- |
| `typecheck`  | 改了某个 package 后            | 只检查该 package 的 TypeScript。                           |
| `clean`      | 包维护/排查 dist 问题          | 删除该 package 的生成产物。                                |
| `build`      | 打包、发布、验证 dist 消费路径 | 编译 package 到 `dist`。日常测试优先走源码，不要默认构建。 |
| `prepack`    | npm pack / publish 前          | 构建当前包和必要的本地依赖。                               |
| `test`       | package 自己有独立测试时       | 只跑该 package 拥有的测试。                                |
| `preflight`  | package 发布前                 | 该 package 的 build + test + eval 组合门禁。               |
| `pack:local` | 手动验证 tarball 时            | 产出本地 `.tgz`。                                          |

判断原则：

- 外部 AI / AIManager 需要质量证据时，优先跑 `velaros quality changed`，让注册器选最小验证集合。
- 只想快速查架构规则时用 `bun run scripts:run check:architecture:changed`；指定文件则用 `bun run scripts:run check:architecture -- src/main/foo.ts`。
- 只有维护某个 package 的发布产物、exports、dist 或 tarball 时，才直接跑 package `build` / `prepack`。
- 如果只是想知道脚本干嘛，先跑 `bun run scripts:help -- --package <pkg>`。

## 分类含义

| 分类                | 含义                                                      |
| ------------------- | --------------------------------------------------------- |
| `dev`               | 本地开发启动或开发期诊断。                                |
| `quality`           | AI / CI 质量管线入口。                                    |
| `architecture`      | 架构、包边界、代码风格守卫。                              |
| `typecheck`         | TypeScript 验证。                                         |
| `test`              | 行为测试。                                                |
| `build`             | dist / app 构建。                                         |
| `packaging`         | pack / publish 相关生命周期。                             |
| `component-library` | 组件库 API / docs / browser。                             |
| `agent`             | Agent 的任务、观测、指令和 repair 网关。            |
| `maintenance`       | 清理、格式化、临时维护。                                  |

## 新增脚本规则

新增 root 或 package script 时必须同步：

1. 高频人类入口才放进 `package.json` 的 `scripts`。
2. 低频 root 命令放进 `scripts/package-scripts/full-root-scripts.mjs`。
3. 所有命令都要补 `scripts/package-scripts/registry.mjs` 的说明元数据。
4. 如果改了 root `package.json`，同步 `ROOT_PACKAGE_SCRIPT_CONTRACT`。
5. 跑 `bun run scripts:help -- --check`；完整命令表变更再跑 `bun run scripts:help -- --full --check`。

这让 `package.json` 保持干净。需要稳定机器协议时，Codex、Cursor、Claude Code 等外部 AI 应优先调用 `velaros ...`；package scripts 只保留给人类作为快捷命令和发现入口。
