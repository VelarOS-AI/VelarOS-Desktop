# VelarOS-Desktop 缺陷审计报告（2026-07-03）

**总评**：工程基建是一流水准——`contextIsolation+sandbox` 全开、IPC 集中注册且业务与 Electron 解耦、chat 存储原子写、616 个测试文件分布合理、自研 arch-guard 把架构规则变成了 CI 强制。**真正的问题不是"代码烂"，而是三个系统性倾向：平台自研惯性（什么都自己造）、宽度失控（0.1.0 版本背着 6 个产品面）、以及几个会随时间复利恶化的设计决策。**

---

## 一、设计缺陷大坑（会复利恶化，优先处理）

### 1. 原型链污染是埋在地基里的雷 — `packages/core/src/extensions.ts`

给 `Array/String/Number/JSON` 原型打补丁（`unique()`、`groupBy()`、`first/last`、`isBlank`……），加全局 `AppError`/`Log`/`Nullable<T>`。代价：

- **与未来 V8 内置冲突是历史必然**。`Array.prototype.groupBy` 提案就是因为 sugar.js 这类原型扩展破坏 web 兼容性，被 TC39 改名成 `Object.groupBy`（SmooshGate 同理）。`unique()`、`sum()`、`first/last` 全踩在活跃提案命名空间上，Electron 每次升级都是一次赌博。
- **所有 package 都不是真正独立的**。有 "publishable package boundaries" 检查，但每个包靠 `velaros-globals.d.ts` 副本 + `copy-velaros-globals-to-dist.mjs` 续命，第三方没法用。`modelCatalog.ts:1` 一个常量文件开头 `import '../extensions'`，副作用 import 已蔓延到不该有副作用的地方。
- `String.prototype.reset()` 返回 `''`、`Number.prototype.reset()` 返回 `0` 是纯粹的怪味 API。

**建议**：不推倒（迁移成本 > 收益），但要**冻结**——arch-guard 加"禁止新增原型扩展"，删 `reset()` 这类零价值成员，把 TC39 提案命名空间列成黑名单。

### 2. `ElectronBrowserRuntime` 是全仓库最大的单点 — 5,542 行、1 个类、约 250 个方法

`packages/browser-runtime/src/ElectronBrowserRuntime.ts` + `CdpBrowserPageDriver.ts`（2,747 行）+ `BrowserSessionManager`（1,049 行）≈ 一万行浏览器运行时，全部压在 **`<webview>` 标签**上——Electron 官方明确"不推荐使用"的原语。代码里已有 `driverKind: 'webview'` 字段（预留了多驱动的心思），但目前只有一个驱动、一个上帝类。

**建议**：不要现在迁移 WebContentsView（大手术），但把 `driverKind` 这个缝真正变成接口——250 个方法按"会话生命周期 / 导航 / 截图与产物 / CDP 事件"切成 4~5 个协作对象，runtime 类只做编排。将来 webview 被废弃时，换的是一个 driver 而不是一万行。**全仓库唯一"必须重构、不重构就是欠债"的地方。**

### 3. 三套并发编排系统在同一进程里共存

- `SubAgentDispatcher`（1,902 行，src/main）— 子 agent 派发、guidance relay、软 deadline
- workspace-crew（broker/mailbox/lease/envelope/correlation-store，agent-runtime + `src/main/workspace/crew/WorkspaceCrewRuntime.ts`）— 完整的分布式系统词汇表
- kernel background-jobs（762 行）— 后台任务

三套系统各有 worker 状态机、取消语义、结果回传路径，却跑在**同一个 Node 进程**里。mailbox/lease/envelope 是给跨机器系统准备的抽象，用在单进程里是投机性泛化。`AgentRunner`（1,475 行）职责一大半就是在三套之间搭桥。

**建议**：裁决哪套是正统。判断：sub-agent dispatcher 是被真实使用的（对标 Claude Code 的 Task 工具）；crew 的 broker/mailbox 层若无真实多实例并行场景，降级成 dispatcher 上的薄封装，删 correlation-store 和 priority-mailbox。

### 4. IPC 边界只有编译期类型，没有运行时校验

约 250 个 channel（`packages/ipc/src/channels.ts`），handler 里 `payload: ChatSendRequest` 全是类型断言。威胁模型不是普通 Electron 应用：**渲染进程嵌着任意网页的 webview、渲染 LLM 生成的 HTML artifact（WidgetFrame）**，IPC 另一端连着文件系统、shell、git。渲染进程一旦被 XSS，250 个 channel 就是 250 个免验证的主进程 API。

**建议**：已依赖 zod 4。给高危 channel（workspace 文件写、命令执行、git、config 写，约 30 个）加 zod 校验，`IpcEndpoint` 基类统一校验 `event.senderFrame` 是主 frame。一周的活，安全收益全仓库最高。

### 5. 手写时区推算是 DST 虫巢 — `src/main/scheduler/ScheduleComputation.ts`

`MaxTzConversionAttempts = 4`、`MaxRRuleCursorAttempts = 12` 魔法数守护的不动点循环，在绕 rrule 出名的时区缺陷。夏令时切换日（跳过/重复的小时）是这类代码的坟场。

**建议**：底层换 `@js-temporal/polyfill`，删 ZonedParts 手工换算；ScheduleComputation.test.ts 加 DST 边界属性测试。典型的"该换包"场景。

---

## 二、可以直接删除的

| 目标 | 依据 |
|---|---|
| `workbenchEnglishWordSet.ts`（9,904 行 TS） | 生成的 1 万词 Set 字面量提交成源码，每次 tsc/eslint/编辑器索引都付全款。改 `.txt` 资产 + vite `?raw`，一小时的活 |
| `String/Number/Array.prototype.reset()` | 零价值原型成员 |
| 根 package.json 的 `@velaros/cli` 依赖 | 应用代码零 import（只有 scripts 质量门用到包本身） |
| crew 的 priority-mailbox / correlation-store（若无真实多实例场景） | 见大坑 3 |
| `workspaceContextId` 别名（146 处） | REFACTOR-WORKLIST 承诺"终态可再清"——不排期就永远留着。folder-session 落地后立刻排纯机械 codemod 提交 |

## 三、可以重构的（按收益排序）

1. **ElectronBrowserRuntime 拆驱动**（大坑 2）——唯一的"必须"。
2. **`src/main/tools/collections/builtin/Categories.ts`（2,266 行）**：工具发现卡片构建、搜索打分、激活引导三件事一个文件。按这三条缝切开即可，缝已在函数命名里。
3. **`packages/agent-runtime/src/agent/history/sanitize.ts`（1,633 行）+ compaction + microCompaction**：历史净化是模型请求正确性核心路径，预算裁剪、工具结果序列化、安全阀混在一起。这里出 bug 是静默的（模型收到坏历史表现为"变笨"），值得拆成流水线阶段 + 每阶段独立快照测试。
4. **hooks/chat 的 156 个文件**：上帝 Provider 拆完后碎片化过度，`runtime/hooks/useChat/` 四层目录躺单文件。不急，下次动 chat 时顺手合并同生命周期 hook，别再加深。

## 四、需要升级 / 该引入的

- **模型目录自动化**：`modelCatalog.ts` 手维护 157 个模型条目。用 models.dev 公开数据做 codegen（保留本地覆盖层），和现有 `generateComponentApi.mjs` 模式一致。
- **pyright 从 dependencies 改按需资源**：现在每个安装包背着约 60MB 的 pyright，已有 `packageCodeGraphResources.mjs`/`packageMarkItDownResources.mjs` 按需模式可复用。
- **崩溃报告**：主进程没有 `crashReporter`、无外部上报。发布前硬缺口，最低配 Electron crashReporter + 本地 minidump + 下次启动提示上传。
- **非原子写补齐**：`ScheduledTaskTranscriptStore.ts:42` 裸 `writeFileSync`、`storage/core/FileSystem.ts:17` 裸 `writeFile`——明明有 `writeJsonFileAtomically`，统一走它，十分钟。

## 五、没有连通的 / 半成品

- **插件市场生产链路断头**：产物源靠 `VELAROS_PLUGIN_ARTIFACT_BASE`，生产环境 GitHub Releases 上传未做。功能演示能跑、用户拿到手是死的。
- **Dev Workbench 对用户可见**：`pageDefinitions.tsx:82` `showInSidebar: true` 且无 dev 门控——内部调试页会出现在发布版侧边栏。
- **folder-session 重写悬在半空**：worklist 说在 `refactor/folder-session-model` 分支，实际工作树在 **main**，混着 scheduler、Select 组件、tasks 三摊不相干改动，最近 5 个提交全叫"暂存"。无法 bisect、无法 review。两个 folder 概念冲突（chat folder vs workspace folder）未裁决。
- 注意力路由 replay/outcome——已核实**接线完成**（`Composition.ts` → `installContextAttentionReplayPersistence`；OutcomeRecorder 在 SessionRuntime 实例化），不是问题。

## 六、薄弱的地方（产品负责人视角)

**宽度失控是最大产品风险。** 0.1.0 背着：chat + 三工作区、mini-IDE（CodeMirror + 三个 LSP + 拼写检查 + 搜索索引）、浏览器自动化、memory 图谱（d3 力导 1,125 行）、调度任务、skills 市场、插件市场、sub-agent 市场、computer-use sidecar、office 工具、组件库浏览器、Dev Workbench。每个都是别人的独立创业项目。自研基建（arch-guard、devFast、39 个 scripts）质量很高，但**基建的精致程度超过了任何单一产品面的完成度**。

Linus 的做法：内核只做调度和 IPC，其他都是用户态。对应到这里——**三工作区 chat 是内核**，浏览器自动化是第一公民能力；workbench mini-IDE、memory 图谱可视化、computer-use 是"用户态"，冻结在能用的状态，接下来三个月全部精力押在"用户从打开 app 到第一次'哇'的完整闭环"。判断标准：砍掉某面板核心闭环不受损，它就不配在 0.1.0 里继续吃维护预算。

---

## 如果只做三件事

1. 高危 IPC channel 加 zod 校验 + senderFrame 检查（安全，一周）
2. main 上的混合工作树拆干净、folder-session 重写回独立分支收尾（流程，两天）
3. ElectronBrowserRuntime 按 driver 缝拆解（架构，唯一的大手术）

其余排队。
