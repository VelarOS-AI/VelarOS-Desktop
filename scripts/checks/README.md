# Checks

仓库级的轻量检查脚本。架构、代码风格与包边界规则在 arch-guard（`packages/arch-guard-velaros` + 根目录 `arch-guard.config.mjs`），新的架构规则写进那里；这里唯一的分层检查是主进程内部各抽象层的方向（`mainRuntimeBoundary.mjs`），arch-guard 的进程分层不再细分主进程内部。`bun run check` 按顺序跑下面这些门与 arch-guard、lint、格式（`check:format`）、类型检查。

| 脚本                              | 检查什么                                                                                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `mainRuntimeBoundary.mjs`         | 主进程文件归入抽象层、IPC 只在单一入口注册、层间依赖方向。                                          |
| `scriptPurposeComments.mjs`       | `scripts/` 只放 `.mjs`/`.js`，顶部有用途说明，不改写内建原型、不经 `globalThis` 取全局对象。        |
| `rootPackageScriptContract.mjs`   | `package.json` 的日常入口与完整根命令表一致，每条根命令与 package 脚本都登记了说明。                |
| `typecheckPartitions.mjs`         | 类型分区的配置形状、根 tsconfig 的 references 与别名、生产源码都有编译归属、测试都是编译根。        |
| `chatStreamRecovery.mjs`          | 流恢复快照与历史投影的恢复路径。                                                                    |
| `migrations.mjs`                  | 数据库迁移全部登记、版本递增不复用。                                                                |
| `noSiblingSourceDependencies.mjs` | 不从兄弟仓源码目录导入（Platform、UI 只经安装的包入口）。                                           |
| `rendererAgentBoundary.mjs`       | 渲染层不导入 Agent 运行时，聊天协议经 `@velaros/ipc/protocol`，并实际打包验证。                     |
| `rendererModelBoundary.mjs`       | 渲染层只用 Model 包的 browser-safe 入口。                                                           |
| `conversationRuntime.mjs`         | 对话运行时集成用例：模式说明、上下文按需注入、归档恢复、准入与取消等。                              |
| `deadExports.mjs`                 | 只在本文件使用却 `export` 的命名导出（零容忍；`:fix` 自动去掉，逃生门 `// check:dead-export-ok`）。 |
| `unreachableSources.mjs`          | 从各进程入口按模块解析走不到的源文件（死文件零容忍；测试不算入口）。                                |
| `normalizeKeyCoverage.mjs`        | `normalize*` 返回的对象键穷举其声明返回类型（棘轮，丢字段须写 `// normalize-drop:`）。              |
| `ipcSurface.mjs`                  | 每条 IPC 通道主进程与渲染侧都有人用，门面的每个方法都有调用方（死接口零容忍）。                     |
| `ipcRiskClassification.mjs`       | 每条 renderer request 通道显式分级，高危通道有 zod 参数 schema（低危表是棘轮）。                    |
| `silentCatchRatchet.mjs`          | 静默吞错逃生口按文件冻结，只准降不准升。                                                            |
| `mainUserFacingCopyRatchet.mjs`   | 主进程会给用户看的中文 AppError 文案只准降（改用 `userFacingError` + i18n key）。                   |

带 `:update` 的变体（`check:ipc-risk:update` 等）只用于收紧基线。`runTests.mjs` 是 `bun run test` 的逐文件测试运行器。
