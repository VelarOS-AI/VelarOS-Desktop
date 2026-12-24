# 代码规范

适用于 `src/`、`packages/`、`scripts/`、`tests/`；目录见 [architecture.md](./architecture.md)，命令见 [development.md](./development.md)。

`门：x` 表示违反即 `bun run check` 失败；`提示：x` 是 arch-guard 的 warning/info 规则，只在输出里列出（code-style 规则按本地包的默认级别执行，放宽的写在 `arch-guard.config.mjs`）；无标注的靠评审。

## 1. 总纲

1. **规则可机械化**：能自动判的写成门（arch-guard 规则或 `scripts/checks/*.mjs`）并挂进 `bun run check`，没挂进去的不算门；写不成门的给出反例与边界。
2. **代码像一个人写的**：同类逻辑一种写法，照仓内同类实现写；不为绕类型报错加防御分支，不造一次性 helper。
3. **失败方向安全**：缺省拒绝，坏输入局部降级，降级留痕，按最坏失败模式设计。

- 新增模式、会话参数、协调器前，先说明现有机制为何不够；同一意图一个入口，一根轴只表达一件事（`executionModes` 只管执行姿态，模型与推理力度各有自己的字段）。
- 删除优先于兼容：直接改调用方，不留过渡别名；确需兼容时写明退场条件。
- 运行时拦截只拦不可逆的伤害或已证明的空转，且首次放行、给出路、不死锁；流程纪律写进提示词。

## 2. TypeScript

- 类型写朴素：不用条件类型链、递归类型表达业务，泛型参数不超过两个。
- 具名函数与方法写返回类型，类成员写访问修饰符；类型用顶层 `import type`，不写 `import('…').X`（门：`velaros/source-layer-boundaries`）。
- `any` 只在动态边界小范围使用并当场收窄；禁 `as unknown as X`（门：`code-style/forbid-double-cast-bridge`），单个 `as` 只用于解析后的桥接、无泛型驱动的返回和配 `satisfies` 的字面量。
- 可枚举的值写字面量联合，铺成表用 `satisfies` 让漏项报错；同一类业务差异集中在其所属规则中，不在多个调用方重复分支。
- 外部输入（IPC、磁盘、env、模型输出）在边界用 zod 或共享守卫解析一次，之后信任类型。
- 运行时判断表达真实的值、类型和缺席语义；可使用 `@velaros-ai/velaros/core` 守卫，但不为统一拼写合并多次读取或改变短路求值。单次原生类型检测只在等价时自动改写（门：`code-style/forbid-raw-runtime-type-guards`）；自定义守卫写成 `x is Foo`，放在 `Foo` 旁边。
- 链路内已保证存在的值用 `!`，跨函数、跨异步的不变量用 `assertPresent` / `assertInvariant`；不写 `if (!x) return` 把断链藏成空转。

### 缺席值

- 可省略的参数、字段写 `field?: T`；值位的"没有"（返回值、状态、存储、IPC 载荷）写 `Nullable<T>`；入口可能省略也可能收到 `null` 时写 `LooseOptional<T>`。它们是全局类型（`src/shared/globals.d.ts`）；运行时原语从 `@velaros-ai/core` 具名导入。
- 声明位不手写 `T | undefined`、`T | null | undefined`（提示：`code-style/forbid-explicit-undefined-union`）。
- `null` 与 `undefined` 按合同在边界归一，需要来回转换就改两层的约定。`toNullable` / `toOptional` 只改变 nullish 值；不要用它们替代真值筛选。保留 `??` 与三元表达式的短路求值，不把默认值改成提前执行的函数参数；禁无意义的 `x ?? undefined`（门：`code-style/forbid-undefined-coalescing`）。
- 按合同决定可选字段是否存在。条件展开、条件赋值或直接字段都可使用；键缺席与 own key 为 `undefined` 不等价，重构须保留枚举、默认值覆盖与序列化行为。
- `normalize*` 返回的对象覆盖声明类型的全部字段，丢字段写 `// normalize-drop: <字段> -- <原因>`（门：`check:normalize-keys`）。

## 3. 错误与失败

- `AppError`（`@velaros-ai/core/error`）是唯一错误类，未知值用 `AppError.from(error, code)` 包装，渲染层用全局 `RendererError`；`src/` 不写 `new Error(`（门：`velaros/source-layer-boundaries`）。code 用 `ErrorCode` 里语义对的，不另造同义码；取消息用 `AppError.getMessage`。
- 主进程要给用户看的错误用 `userFacingError(code, 日志文案, { key, params })`（`@shared/UserFacingError`，key 为 i18n 键），渲染层用 `translateAppErrorMessage` 显示，`message` 只进日志（门：`check:main-user-copy`）。
- `catch` 必须处理：向上抛、返回错误结果、提示用户，或至少 `log.caught` 记下回落原因（门：`code-style/require-error-logging`）。尽力而为的静默写 `// arch-guard:silent-catch-ok <原因>`，它与空 `catch`、`.catch(() => null)` 同计入逐文件棘轮，只减不增（门：`check:silent-catch`）。
- 安全相关入参（来源信任、授权结果）必填，不给默认值。
- 坏输入局部降级（占位或跳过并记日志），不让整块界面消失，无声的 `if (!handler) return` 是反例；给用户的失败要说明下一步。启动路径的可选组件失败只降级，运行期不变量破损立即抛。
- 可能失败的动作（校验、解析、落盘、跨进程调用）排在写状态、广播之前，做不到就给幂等回滚；释放挂在真正持有资源的作用域。
- 能力下线时同步收回 IPC 通道、参数、schema 与入口，不留"照收参数、永不生效"的面。

## 4. 函数与模块

- 一个文件一个主题，不建杂物箱式的 `types.ts` / `utils.ts`；顺序为 imports → 类型 → 常量 → 主导出 → 私有辅助；过了约 800 行就数主题，多于一个就拆。
- 无语义的一行转发直接内联（提示：`code-style/forbid-trivial-function-wrapper`）；应用源码直接导入实现文件，文件不做纯转导出（门：`velaros/source-layer-boundaries`）。
- `if` 嵌套不超过 4 层，用早返（提示：`code-style/prefer-early-return`）；单语句 guard 写 `if (!item) return null`。
- 两种表示之间只有一个转换器；同名字段搬运用 spread（门：`code-style/forbid-field-remap`）。
- 判定写成纯函数，IO（fs、网络、Electron、时钟）从外面注入，便于测试。
- 只 export 有跨文件消费者的名字，预留的写 `// check:dead-export-ok <原因>`（门：`check:dead-exports`）；`index.ts` 出口只为跨目录消费者建。
- 命名：类型、类、组件、模块级常量用 `PascalCase`，函数、变量、实例用 `camelCase`；布尔加 `is` / `has` / `can`，回调加 `on`；不用 `Manager2`、`TempXxx` 这类弱名，一词一义。文件名随主导出的大小写，`docs/` 文件名小写（门：`docs/markdown-path-lowercase`）。
- 阈值、上限、存储键写成具名常量，不散写字面量。
- 显式转换按输入和值语义选用，不按前后端强制拼写；例如 `Number(value)` 可接收 BigInt，一元 `+` 不可。禁止创建基本类型包装实例（门：`velaros/code-style/forbid-primitive-wrappers`）。定时器用 `useTimerScope`（React）或 `TimerScope`（门：`code-style/forbid-raw-timers`）。
- 日志用 `Log.tag('Scope')`，catch 里用 `log.caught`，不写 `console.*`（门：`code-style/forbid-console`）；去向由 transport 决定，业务代码不手写落盘或上报。
- Platform 与 UI 只经包入口导入（门：`check:sibling-sources`）；本仓包的 README 含 `## Responsibility`、`## Public Imports`、`## Boundary`（门：`velaros/publishable-package-boundaries`）。
- `scripts/**` 只写 `.mjs` / `.js`，首行写 `// 用途：…`（门：`check:scripts`）；根命令登记在 `full-root-scripts.mjs`，`package.json` 只放日常入口（门：`check:script-contract`）。

## 5. 主进程与 IPC

`src/main/` 除 `index.ts` 外归入六层，每层只有登记的一级子目录，不建 `impl/`（门：`check:main-runtime-boundary`）：

- `bootstrap/`：`ipc.ts`（唯一 IPC 注册入口）、`assembly/`（组合根 `Composition.ts`）、`runtime/`。
- `adapters/` 包含 `ipc/`、`hooks/`、`windows/` 和本机回环 HTTP 入口 `publicApi/`，依赖向内指向应用层。
- `application/`（`runtime/`、`state/`、`services/`）不依赖 `bootstrap`、`adapters`。
- `infrastructure/`（`storage/`、`native/`、`HttpClient.ts`、`StandardNodeRuntime.ts`）不依赖以上三层。
- `domain/`（`types/`、`rules/`）与平铺的 `utils/`（纯函数，无 class）不依赖 `bootstrap`、`application`、`adapters`（IPC schema 原语除外），对 `infrastructure` 只做类型导入。

规则：

- 依赖从构造参数注入，不写 `getXxxService()` 惰性单例；模型运行时只在 bootstrap 创建（门：`velaros/model-runtime-composition`）。
- `node:fs` 只在 `infrastructure/storage/` 与登记的存储所有者里导入，原子写用 `@velaros-ai/core/utils/FilePersistence`（门：`velaros/source-layer-boundaries`）。
- 主进程对 `@velaros-ai/*` 只用静态 `import`，新包在 `scripts/build/` 的内联或外部 ESM 名单里登记（门：`velaros/main-bundle-platform-packages`）。
- `src/shared` 只放两端共用的产品私有契约，新文件要登记（门：`velaros/shared-core-single-source`）；它不依赖 main、renderer、preload，renderer 也不依赖 main、preload（门：`imports/layer-boundaries`）。
- 新 IPC 通道同时改 `packages/ipc/src/channels.ts`、`contracts.ts`、`adapters/ipc/*Ipc.ts` 与 `src/renderer/src/ipc.ts`（门：`velaros/ipc-strong-bindings`）。处理者继承 `IpcEndpoint`，请求通道用 `handleResult`，`handleRaw` 只给流式通道。
- 每条 renderer request 通道必须分级：进 `senderPolicy.ts` 的 `HighRiskRendererIpcChannels` 并配 zod 参数 schema，或在 `scripts/checks/ipcRiskClassification.lowrisk.json` 写明理由（门：`check:ipc-risk`）。
- 请求一律先过 `assertTrustedIpcSender`，以实际主 frame 的 URL 校验来源（门：`check:ipc-risk`）；放松安全的开关（跳过确认、扩大授权）由主进程按用户设置解析，不接受请求参数放宽。
- preload 只经 `contextBridge` 暴露 `window.electron` 的窄 IPC 桥（门：`velaros/ipc-strong-bindings`）。

## 6. 渲染层

- 新增 Desktop 管理页使用 `@/components/shell/DesktopPage`。页面传入标题、可选说明、页签或操作和正文。内容宽度、页边距、页头分隔线、正文起始间距和窄容器排版统一在 `DesktopPage.module.css` 维护。默认整页滚动，固定工具栏、列表独立滚动的页面使用 `scroll="content"` 并由列表承接滚动。

- `pages/` 只做路由与组合，数据、IPC、状态迁移进 `features/` 或 hook；路由与侧栏导航由 `pages/registry` 的页表驱动（门：`velaros/renderer-registries`）。
- 调主进程只经 `@/ipc` 的 `rendererIpc`，`window.electron` 只在 `src/renderer/src/ipc.ts` 出现，`components/settings/**` 只渲染（门：`velaros/source-layer-boundaries`）。组件只收 view model 与回调，IPC 放在 hook 或 feature surface。
- 渲染侧不导入 `@velaros-ai/agent`，聊天协议走 `@velaros/ipc/protocol`（门：`check:renderer-agent`）；Model 包只用浏览器入口（门：`check:renderer-model`）。
- 导入走别名，不从根桶（`@/components`、`@/hooks`…）或整片实现的桶（`@/components/shell`、`@/features/agentSurface`）导入，运行时 import 不成环（门：`velaros/source-layer-boundaries`）；i18n 直接导入 `@/i18n/core` 与 `@/i18n/messages` 中对应的实现文件；弹层用 `@velaros-ai/ui` 的原语，不直接引 Radix Popover（门：`imports/forbidden-imports`）。
- 一份状态一个 owner，能推导的用 selector，不复制副本；聊天状态只经 `chatStore.ts`（zustand）的 action 写；Provider value 按职责分组，不平铺（门：`velaros/object-assembly`）。
- 流式正文的揭示只由起搏器驱动，组件层不加打字机（见 [chat-stream-rendering.md](./chat-stream-rendering.md)）。
- hook 依赖表列全外部值，刻意少列要写原因；参与身份、授权、路由、落盘 key 的依赖漏写就是 bug。
- JSX 子节点的渲染或缺席可用布尔条件加 `&&`；保留组件返回和属性的类型合同，避免把 `0` 渲染出来。`data-*` 的缺席、`"false"` 与 `"true"` 含义不同，尤其是存在选择器；只对明确的字符串布尔三元作等价简化（门：`code-style/prefer-conditional-jsx-and`、`code-style/prefer-boolean-data-attributes`）。
- 可独立失败的单元（页面、设置分区、单条消息、预览）各包 `RenderErrorBoundary`，传 `selfHeal={renderErrorSelfHealPort}`（见 [renderer-stale-chunk-selfheal.md](./renderer-stale-chunk-selfheal.md)）。
- 样式统一放在 `src/renderer/src/styles/`，组件样式写 CSS Module，TSX 不写样式类字符串；类名用 `StyleUtils.bindCx(styles)` 组合，`--ui-*` 必须已声明，`styles/` 下主文件名不重复（门：`velaros/renderer-styles`）。颜色、间距、圆角、字号用 token，布局先用 `@velaros-ai/ui` 原语，重构不改变视觉。
- 用户可见文案进 `i18n/messages/` 的 `zh-CN.ts` 与 `en-US.ts`，两边的键与 `{param}` 一致（门：`i18n/locale-key-parity`）；组件里用 `t(key)`，不写 `isZh ? … : …`（门：`velaros/code-style/forbid-iszh-locale-copy-ternary`）。
- 中文界面的功能名称与说明统一使用中文：团队、人才库、团队负责人、工作台、能力、技能。品牌、代码标识、路径和文件格式保留正式名称；英文界面使用对应英文文案，不混用界面语言。

## 7. 注释与文档

- 注释写中文，导出声明上的 JSDoc 豁免（提示：`code-style/require-chinese-comments`）；文件头一句话写职责，职责变了同步改。
- 写为什么与约束（不能改的理由、平台差异、安全边界、退场条件、否决过的方案），不复述代码；复杂核心写清入口与关键不变量。
- 长期规则、坑与平台差异写进 `docs/`，主流程、协议、存储格式变了同步文档；文档只写现状与原因，不记流水账，链接只指向存在的文件（门：`docs/markdown-link-integrity`）。
- 不留裸 `TODO` / `FIXME`，确需留的写清退场条件。

## 8. 测试与验证

- 测试只放 `tests/`，路径镜像被测代码（`tests/src/…`、`tests/scripts/…`），别处不放 `*.test.*`（`testLocationPolicy` 测试会拦）；临时脚本放 `scratchpad/`。
- TS 测试 `*.test.ts` 用 Bun 跑，且须是类型分区的编译根（门：`check:typecheck-partitions`）；脚本测试写 `*.test.mjs`（`node:test`），单跑用 `node --test`。批量只用 `bun run test`（逐文件隔离）。
- 断言行为与契约，清单从登记表反查，不写死会正常增减的枚举；安全门的测试走真实接缝，只测谓词不算。
- 按相关模块成批完成后统一验证；提交前跑 `bun run check`，行为变化增加真实接缝的回归。自动修复仅用于已证明等价的规则，通过门禁不能替代行为验证；类型检查只用 `bun run typecheck`。
- 基线只减不增：`scripts/checks/*.baseline.json` 与低危 IPC 表只准缩小，修掉存量后用对应 `:update` 收紧，不拿它放进新违规。arch-guard 不提交基线，error 级规则对存量同样生效；提示级规则要求新代码写干净。

## 9. 提交

- 提交前核对暂存集（`git diff --cached --name-only`），用精确 pathspec 只暂存本次改动；不用 `git add -A`、`git stash`（同一工作区可能有并行实例）。
- 一次提交只做一件事；不提交调试日志、密钥与临时文件。
- 首行 `type(scope): subject`（`feat`、`fix`、`refactor`、`perf`、`test`、`style`、`docs`、`build`、`chore`），正文写改了什么、为什么；空信息主题（`wip`、`update`、`暂存`…）会被 `.husky/commit-msg` 拒绝。
- 推送与发版由用户决定。
