# Checks

仓库级的轻量检查脚本。公共执行器和检查引擎来自开发依赖 `@velaros-ai/engineering`。架构、代码风格与包边界规则在 arch-guard（`packages/arch-guard-velaros` + 根目录 `arch-guard.config.mjs`），新的架构规则写进那里；这里唯一的分层检查是主进程内部各抽象层的方向（`mainRuntimeBoundary.mjs`），arch-guard 的进程分层不再细分主进程内部。`bun run check` 经 `runQualityChecks.mjs` 在 240 秒共享预算内运行这些门、arch-guard、lint、格式、顺序类型检查和一次日常回归。独立源码门最多两路，逐文件测试最多四路；lint 与类型检查不重叠。

| 脚本                              | 检查什么                                                                                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `mainRuntimeBoundary.mjs`         | 主进程文件归入抽象层、IPC 只在单一入口注册、层间依赖方向。                                          |
| `scriptPurposeComments.mjs`       | `scripts/` 只放 `.mjs`/`.js`，顶部有用途说明，不改写内建原型、不经 `globalThis` 取全局对象。        |
| `rootPackageScriptContract.mjs`   | `package.json` 的日常入口与完整根命令表一致，每条根命令与 package 脚本都登记了说明。                |
| `typecheckPartitions.mjs`         | 类型分区的配置形状、根 tsconfig 的 references 与别名、生产源码都有编译归属、测试都是编译根。        |
| `chatStreamRecovery.mjs`          | 流恢复快照与历史投影的恢复路径。                                                                    |
| `noSiblingSourceDependencies.mjs` | 不从兄弟仓源码目录导入（Platform、UI 只经安装的包入口）。                                           |
| `rendererAgentBoundary.mjs`       | 渲染层不导入 Agent 运行时，聊天协议经 `@velaros/ipc/protocol`，并实际打包验证。                     |
| `rendererModelBoundary.mjs`       | 渲染层只用 Model 包的 browser-safe 入口。                                                           |
| `deadExports.mjs`                 | 只在本文件使用却 `export` 的命名导出（零容忍；`:fix` 自动去掉，逃生门 `// check:dead-export-ok`）。 |
| `unreachableSources.mjs`          | 从各进程入口按模块解析走不到的源文件（死文件零容忍；测试不算入口）。                                |
| `cssModuleClasses.mjs`            | CSS Module 里的类都有组件用到，组件引用的类、样式引用的动画都有定义（死样式与悬空引用零容忍）。     |
| `normalizeKeyCoverage.mjs`        | `normalize*` 返回的对象键穷举其声明返回类型（零容忍，丢字段须写带原因的 `// normalize-drop:`）。    |
| `ipcSurface.mjs`                  | 每条 IPC 通道主进程与渲染侧都有人用，门面的每个方法都有调用方（死接口零容忍）。                     |
| `ipcRiskClassification.mjs`       | 每条 renderer request 通道显式分级，高危通道有 zod 参数 schema（低危表是棘轮）。                    |
| `silentCatchRatchet.mjs`          | 静默吞错逃生口按文件冻结，只准降不准升。                                                            |
| `mainUserFacingCopyRatchet.mjs`   | 主进程会给用户看的中文 AppError 文案只准降（改用 `userFacingError` + i18n key）。                   |

保留的 `:update` 变体先验证现有基线和本次准入，拒绝新增文件、类别或计数上涨，只发布已允许项的收紧；坏表、缺表和扫描失败不会创建或修复基线，无变化时保留原字节。`normalize-keys` 没有基线或更新入口。`runTests.mjs` 是 `bun run test` 的限时逐文件测试运行器，`@velaros-ai/engineering/quality` 负责共享截止时间和进程树回收。原生安装包验收显式运行 `bun run test -- --native`；详情见 [测试说明](../../tests/README.md)。

CI 使用 `bun run check -- --scope source` 与 `bun run check -- --scope tests` 两个并行 job，分别运行完整源码门与完整日常回归，各沿用 240 秒预算及五分钟 job 上限。类型分区保持顺序执行，测试只执行一次。
