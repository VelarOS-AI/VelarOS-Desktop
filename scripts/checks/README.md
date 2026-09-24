# Checks

仓库级的轻量检查脚本。架构、代码风格与包边界规则在 arch-guard（`packages/arch-guard-velaros` + 根目录 `arch-guard.config.mjs`），不要在这里加 architecture 类脚本。`bun run check` 按顺序跑下面这些门与 arch-guard、类型检查。

| 脚本                              | 检查什么                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| `mainRuntimeBoundary.mjs`         | 主进程文件归入抽象层、IPC 只在单一入口注册、层间依赖方向。                                   |
| `scriptPurposeComments.mjs`       | `scripts/` 只放 `.mjs`/`.js`，顶部有用途说明，不改写内建原型、不经 `globalThis` 取全局对象。 |
| `rootPackageScriptContract.mjs`   | `package.json` 的日常入口与完整根命令表一致。                                                |
| `typecheckPartitions.mjs`         | 类型分区的配置形状、生产源码都有编译归属、测试都是分区编译根。                               |
| `chatStreamRecovery.mjs`          | 流恢复快照与历史投影的恢复路径。                                                             |
| `migrations.mjs`                  | 数据库迁移全部登记、版本递增不复用。                                                         |
| `noSiblingSourceDependencies.mjs` | 不从兄弟仓源码目录导入（Platform、UI 只经安装的包入口）。                                    |
| `rendererAgentBoundary.mjs`       | 渲染层不导入 Agent 运行时，聊天协议经 `@velaros/ipc/protocol`，并实际打包验证。              |
| `rendererModelBoundary.mjs`       | 渲染层只用 Model 包的 browser-safe 入口。                                                    |
| `projectPrompts.mjs`              | 项目空间提示词的构造与上下文估算（含真实 HTTP 流用例）。                                     |
| `deadExports.mjs`                 | 只在本文件使用却 `export` 的命名导出（零基线；逃生门 `// check:dead-export-ok`）。           |
| `normalizeKeyCoverage.mjs`        | `normalize*` 返回的对象键穷举其声明返回类型（棘轮，丢字段须写 `// normalize-drop:`）。       |
| `ipcRiskClassification.mjs`       | 每条 renderer request 通道显式分级，高危通道有 zod 参数 schema（低危表是棘轮）。             |
| `silentCatchRatchet.mjs`          | 静默吞错逃生口按文件冻结，只准降不准升。                                                     |
| `mainUserFacingCopyRatchet.mjs`   | 主进程会给用户看的中文 AppError 文案只准降（改用 `userFacingError` + i18n key）。            |

带 `:update` 的变体（`check:ipc-risk:update` 等）只用于收紧基线。`runTests.mjs` 是 `bun run test` 的逐文件测试运行器。
