# Agent 开发约束

先读 [docs/architecture.md](docs/architecture.md)（布局与主线）、[docs/development.md](docs/development.md)（命令、测试、门禁、验证）和 [docs/code-standard.md](docs/code-standard.md)（代码规范）。

## 基本约定

- 未经我针对当前任务明确允许，禁止擅自在用户可见的 UI 中新增展示项或文案，包括内部任务计划、运行状态等内部信息，以及括号里的小字提示或补充说明。
- 包管理只用 Bun。Platform（`../VelarOS-Platform`）与 UI（`../VelarOS-UI`）按清单中的固定依赖快照与发布版本消费，联调可使用本机链接；只经包入口导入。
- 正式消费清单、发布库归档清单和锁文件不保留 `overrides` 或 `resolutions`；Platform 基础包、能力包和 UI 直接固定 GitHub Release 归档 URL。普通 Bun 解析必须使用唯一基础实例；不能满足时回依赖所属仓修复，不在 Desktop 强制覆盖。临时开发覆盖不得进入正式清单或锁文件。
- 问题属于 Platform、UI 或其他依赖仓库时，必须回所属仓库修复根因并完成对应验证，再由 Desktop 消费修复后的依赖；不要在 Desktop 添加绕过、重复实现、兼容分支或兜底补丁，也不要直接修改 node_modules。跨仓修改和接口变更先与维护者确认；本次会话已明确授权的范围不重复确认。
- 用户批准的窄例外：非本项目维护的第三方 PPTX 依赖可消费可重现的 Bun 源码补丁，保留官方固定依赖，记录原版来源、源提交、上游 PR 与撤销条件，见 [依赖补丁](patches/README.md)。不增加 Desktop 行为绕过或维护发行分支；上游正式修复版本可消费并通过必要验证后撤销。Platform、UI 及其他依赖仍遵循所属仓根修规则。
- 底层架构与存储格式调整默认直接切换新实现，不保留旧格式读取、旧路径回退或迁移代码；只有用户明确要求兼容时才设计兼容方案。
- 模块排查与重构遵循《代码整洁之道》（Clean Code）：职责单一、命名清晰、减少重复状态和无意义抽象，删除无用兼容与兜底；保留必要的权限、并发、取消和数据保护。并行代理的任务说明也要明确这一要求。
- `package.json` 的 `dependencies` 只放主进程运行时从 node_modules 加载的包（安装包只带它的依赖闭包）；只在渲染进程用、或已打进 bundle 的放 `devDependencies`。
- 测试只放 `tests/`，路径镜像被测代码；单个文件用 `bun test ./tests/src/<path>` 或 `node --test tests/scripts/<path>`，批量只用 `bun run test`。
- 按模块或相关变更成批处理，完成一批后只跑一次最小必要的受影响测试并提交；主 agent 合并去重安排，子 agent 不各自整仓验证。保留已通过结果，失败只定向复查实际修复或未覆盖项；不默认跑全量回归、压力测试、长时间 E2E、大型矩阵或重复生产构建。
- 提交前集中跑 `bun run format` 与 `bun run check -- --scope source`，再按变更选择必要相关测试；不使用默认全量 `check` 代替批次判断（`check:format` 会拦未排版的文件）。逐项核对暂存集，只暂存本次改动；不要用 `git stash`。
- 验证真实运行走 `bun run scripts:run dev:smoke`、CDP 或 velar-hooks（见 [docs/headless-driving.md](docs/headless-driving.md)），不要接管用户屏幕。

## 类型检查资源边界

- 类型检查只运行 `bun run typecheck`（四个分区顺序执行，全量约 5 秒）；只看一侧时用 `bun run scripts:run typecheck:node` / `typecheck:web`。
- 分区配置在 `tsconfig/`（共用选项在 `tsconfig/base.json`）；禁止对整个源码树启动单个 TypeScript Program。
- 类型检查必须保持顺序执行，并保留单分区 2GB 内存、45 秒超时和低 CPU 优先级限制。
- 某个分区超过预算时继续拆分分区，不得提高内存或超时绕过限制。

## 模型行为与系统边界

- 先对照请求、上下文、执行回执和交付记录，区分系统缺陷、模型判断偏差与外部故障。针对可复现的系统原因修复，模型能力差异留在评测中。
- 禁止把个别模型的失误、单次失败、特定题目、文件名或预期答案固化成生产分支、提示词或兜底规则。提示词只描述通用职责、接口、权限和可验证的约束。适配供应商或模型须有可验证的协议或能力依据。
- 验证要覆盖不同类型的任务和反例。涉及模型行为时做跨模型对照，独立核验交付结果与副作用，并分别记录系统开销和模型表现。
