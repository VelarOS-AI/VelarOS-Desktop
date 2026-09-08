# Package Scripts

> `package.json` 只保留常用命令；完整 root 命令表在
> [`scripts/package-scripts/full-root-scripts.mjs`](../scripts/package-scripts/full-root-scripts.mjs)，命令含义、分类、使用对象集中登记在
> [`scripts/package-scripts/registry.mjs`](../scripts/package-scripts/registry.mjs)。

## 查询入口

```bash
velaros help
velaros agent manifest --json
velar --help
bun run scripts:help
bun run scripts:help -- --package @velaros-ai/memory
bun run scripts:help -- --category quality
bun run scripts:help -- --audience ai
bun run scripts:help -- --full
bun run scripts:help -- --json
bun run scripts:help -- --check
bun run scripts:run check:architecture:fix
```

Platform Agent 运维使用 `velaros`，独立 VelarOS Terminal 使用 `velar`。`scripts:help` 默认只展示 root `package.json` 里的常用命令和 package 生命周期脚本；`--full` 展示完整 root 命令表。`--json` 给外部 AI / CI 使用，`--check` 用来确认当前展示范围里的命令都有登记说明。

## 日常优先入口

| 需求              | 命令                                                              | 说明                                                                                                 |
| ----------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 启动桌面开发环境  | `bun run dev`                                                     | 日常开发入口。                                                                                       |
| 完整仓库门禁      | `bun run check`                                                   | 发布前或高风险跨层改动再跑。                                                                         |
| 1.0 发布门禁      | `bun run scripts:run release:1.0`                                 | 组件 API、工具 schema、全仓类型、workspace preflight、当前差异架构和 diff 空白检查。                 |
| 构建桌面应用      | `bun run build`                                                   | 会先跑完整 `check`，用于全仓清理与完整构建。                                                         |
| 本机发布 macOS    | `bun run release`                                                 | 仅在 Apple Silicon Mac 构建、公证、上传 darwin-arm64 并本地签署 catalog；不触发 Actions。            |
| 使用统一 CLI      | `velaros help`                                                    | `@velaros-ai/cli` 提供的正式命令行门面。                                                             |
| 查看脚本说明      | `bun run scripts:help`                                            | 默认只看常用命令；加 `-- --full` 查看完整命令表。                                                    |
| 上线前 Agent 场景 | `bun run agent-lab sample --provider <id> --model <id> --count 3` | 从大型独立场景中做可复现分层随机抽样；外部监督用 `observe` / `abort`，事后用 `analyze-sample` 汇总。 |
| 审计 Agent 任务   | `bun run agent-lab audit --session <id>`                          | 零模型调用审计真实任务；复现问题用显式 `promote` / `replay`。                                        |

## 完整命令表

低频、AI、维护、组件库和架构细分命令不再直接放进 root `package.json`，统一通过 `scripts:run` 调用：

| 需求                 | 命令                                             | 说明                                                                                                         |
| -------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 自动修复架构样式     | `bun run scripts:run check:architecture:fix`     | AI 改完代码后优先运行，清理确定性的架构和代码样式问题。                                                      |
| 验证脚本规范         | `bun run scripts:run check:scripts`              | 校验 `scripts` 下的 `.mjs` 或 `.js` 符合 JS-only、顶部用途说明、禁止原型扩展/全局对象接入的规范。            |
| 运行 1.0 发布门禁    | `bun run scripts:run release:1.0`                | 固化 1.0 当前发布口径，覆盖组件 API、工具 schema、分区 typecheck、workspace preflight 与 changed arch gate。 |
| 只查当前差异架构     | `bun run scripts:run check:architecture:changed` | 只覆盖 git diff 和未跟踪文件。                                                                               |
| 启动自动重启开发环境 | `bun run scripts:run dev:auto`                   | 低频 dev 变体，不挤在 root scripts 里。                                                                      |
| 查看完整 root 命令   | `bun run scripts:help -- --full`                 | 展示 `full-root-scripts.mjs` 的完整命令表。                                                                  |
| 验证 Agent Lab 契约  | `bun run scripts:run check:agent-lab`            | 零模型调用校验真实任务协议、CLI、验收器、驱动探针和隔离夹具。                                                |

## VelarOS CLI 入口

Agent 制品观测走 Platform CLI；独立 Host 运维归 VelarOS Terminal。模型工具不复制为 CLI runner：

| 需求                    | 命令                                             | 说明                                             |
| ----------------------- | ------------------------------------------------ | ------------------------------------------------ |
| 查看 Agent CLI manifest | `velaros agent manifest --json`                  | 查看内置 Agent CLI 门面的稳定命令清单。          |
| 查看 Agent 任务状态     | `velaros agent status --workspace-root . --json` | 读取 workspace 中最近一次任务 artifact。         |
| 更新 Platform CLI       | 合并 Platform 发布后生成的升级 PR                | 从 GitHub Packages 更新 `velaros` bin 与锁文件。 |
| 启动 Terminal TUI       | `velar --project-root .`                         | 启动独立终端产品，不启动 Desktop。               |
| 查看 Terminal 状态      | `velar status --json`                            | 通过本机 IPC 读取 Terminal 进程状态。            |
| 启动确定性无头模式      | `velar --headless --project-root .`              | 保留适合脚本与 CI 的 ANSI-free 输出。            |

## Packages 通用脚本

绝大多数 `packages/*/package.json` 里的脚本是固定生命周期；`@velaros-ai/ui` 额外提供组件库开发入口：

- `bun run --cwd ../VelarOS-Platform/packages/ui dev`：启动独立网页版组件库（`@velaros-ai/ui` 住 **VelarOS-Platform 单仓** `../VelarOS-Platform/packages/ui`）；自动化验证可追加 `-- --no-open`。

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

- 外部 AI / AIManager 需要质量证据时，优先跑 `bun run check`；只想快速查架构规则时用 `bun run scripts:run check:architecture:changed`，指定文件则用 `bun run scripts:run check:architecture -- src/main/foo.ts`。
- 只有维护某个 package 的发布产物、exports、dist 或 tarball 时，才直接跑 package `build` / `prepack`。
- 如果只是想知道脚本干嘛，先跑 `bun run scripts:help -- --package <pkg>`。

## 分类含义

| 分类                | 含义                                     |
| ------------------- | ---------------------------------------- |
| `dev`               | 本地开发启动或开发期诊断。               |
| `quality`           | AI / CI 基础门禁入口。                   |
| `architecture`      | 架构、包边界、代码风格守卫。             |
| `typecheck`         | TypeScript 验证。                        |
| `build`             | dist / app 构建。                        |
| `packaging`         | pack / publish 相关生命周期。            |
| `component-library` | 组件库 API / docs / browser。            |
| `agent`             | Agent 的任务、观测、指令和 repair 网关。 |
| `maintenance`       | 清理、格式化、临时维护。                 |

## 新增脚本规则

新增 root 或 package script 时必须同步：

1. 高频人类入口才放进 `package.json` 的 `scripts`。
2. 新增 `scripts` 下的 `.mjs` 或 `.js` 文件必须在顶部写 `// 用途：...`；不要新增 `.ts` 脚本，也不要接入 VelarOS 原型扩展、`@velaros-ai/core/extensions` 或 `globalThis` helper。新增后通过 `bun run scripts:run check:scripts`。
3. 低频 root 命令放进 `scripts/package-scripts/full-root-scripts.mjs`。
4. 所有命令都要补 `scripts/package-scripts/registry.mjs` 的说明元数据。
5. 如果改了 root `package.json`，同步 `ROOT_PACKAGE_SCRIPT_CONTRACT`。
6. 跑 `bun run scripts:help -- --check`；完整命令表变更再跑 `bun run scripts:help -- --full --check`。

这让 `package.json` 保持干净。需要稳定机器协议时，Codex、Cursor、Claude Code 等外部 AI 应优先调用 `velaros ...`；package scripts 只保留给人类作为快捷命令和发现入口。
