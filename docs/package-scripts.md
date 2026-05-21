# Package Scripts

> `package.json` 只保留可执行命令；命令含义、分类、使用对象集中登记在
> [`scripts/package-scripts/registry.mjs`](../scripts/package-scripts/registry.mjs)。

## 查询入口

```bash
bun run scripts:help
bun run scripts:help -- --package @velaros/core
bun run scripts:help -- --package packages/core
bun run scripts:help -- --category quality
bun run scripts:help -- --audience ai
bun run scripts:help -- --json
bun run scripts:help -- --check
```

`--json` 给外部 AI / CI 使用，`--check` 用来确认所有 root 和 package scripts 都有登记说明。

## 日常优先入口

| 需求                         | 命令                                               | 说明                                                                                                       |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 启动桌面开发环境             | `bun run dev`                                      | 日常开发入口。                                                                                             |
| 看当前改动会跑哪些验证       | `bun run quality:select`                           | 只做选择分析，不执行测试。                                                                                 |
| 自动修复架构样式             | `bun run check:architecture:fix`                   | AI 改完代码后优先运行，清理确定性的架构和代码样式问题。                                                    |
| 只查当前差异架构             | `bun run check:architecture:changed`               | 类似 eslint 的 changed-files 模式，只覆盖 git diff 和未跟踪文件。                                          |
| 验证当前改动                 | `bun run quality:changed`                          | 按 changed files 跑最小质量闭环并输出报告。                                                                |
| 查看最近质量结果             | `bun run quality:explain`                          | 给人和 AI 看的 Markdown brief。                                                                            |
| 人工查看内部 AI 监督工具清单 | `bun run self-iteration:task-tools -- list --json` | 人类调试用快捷入口；外部 AI 本地调用走 `scripts/self-iteration/ai-local-cli.mjs`，不要经 package scripts。 |
| 完整仓库门禁                 | `bun run check`                                    | 发布前或高风险跨层改动再跑。                                                                               |
| 构建桌面应用                 | `bun run build`                                    | 会先跑完整 `check`，只在打包/发布时使用。                                                                  |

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

- 日常代码改动优先从根目录跑 `quality:changed`，让注册器选最小验证集合。
- 只想快速查架构规则时用 `bun run check:architecture:changed`；指定文件则用 `bun run check:architecture -- src/main/foo.ts`。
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
| `self-iteration`    | 外部 AI 监督 VelarOS 内部 AI 的任务、观测和 repair 网关。 |
| `maintenance`       | 清理、格式化、临时维护。                                  |

## 新增脚本规则

新增 root 或 package script 时必须同步：

1. `package.json` 的 `scripts`。
2. `scripts/package-scripts/registry.mjs` 的说明元数据。
3. 如果是 root script，同步 `ROOT_PACKAGE_SCRIPT_CONTRACT`。
4. 跑 `bun run scripts:help -- --check`。

这让 `package.json` 保持干净。需要稳定机器协议时，Codex、Cursor、Claude Code 等外部 AI 应直接调用对应 `scripts/*` CLI 入口；package scripts 只保留给人类作为快捷命令和发现入口。
