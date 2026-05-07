# VelarOS Desktop 工程规范

> 本文件只回答工程组织问题。
> 通用硬规则见 [rules.md](./rules.md)，服务层规则见 [service-rules.md](./service-rules.md)，渲染层规则见 [renderer-rules.md](./renderer-rules.md)，产品方向见 [product.md](./product.md)。

## 目标

`velaros-desktop` 当前以 Electron 桌面应用承载开发。短期目标是把这款桌面应用做成第一验证产品；长期目标是沉淀可被多个 AI 产品复用的 Agent OS Kernel。

核心技术方向是：

- `Runtime Core`：agent loop、model runtime、context、tool execution、execution graph、scheduler
- `Capability Layer`：工具、MCP、browser、workspace、system、app connector、permission policy
- `State Layer`：execution、event log、session、memory、knowledge、artifact、trace
- `Product API Layer`：IPC、local API、SDK、event stream、product shell integration

工程规范的目标不是“写得像大公司”，而是保证桌面验证产品能快速迭代，同时这些内核层后续还能持续演进而不失控。Electron renderer 和当前聊天 UI 是第一款 reference product 的界面，不是内核唯一边界。

## 开发顺序

开发新能力时，默认遵循下面的顺序：

1. 先确认边界和归属层级
2. 读对应 [modules](./modules/readme.md) 文档，确认入口、职责和测试锚点
3. 缺基础设施就先补基础设施
4. 再补 domain 规则
5. 再补 service / tool / IPC 编排
6. 最后补 UI 或调用入口

新增能力时必须先判断它属于 kernel 还是当前桌面验证产品。只能服务单个产品体验的功能可以先留在产品侧；沉淀为多产品复用能力后再进入 kernel core。

常见顺序：

- 持久化能力：`schema -> migration -> repository`
- 业务能力：`repository -> domain -> service`
- Agent 调用链：`service -> tool -> runtime integration`
- 跨进程能力：`shared types -> IPC -> preload -> renderer`

## 文档 Harness

文档是本项目的长期上下文，不是事后说明。模块行为变化时必须同步文档，避免后续 AI 因上下文丢失偏离主线。

规则：

- 每个长期模块必须在 `docs/modules/` 有对应说明。
- 新增长期模块时复制 [harness/module-doc-template.md](./harness/module-doc-template.md)。
- 改变主路径时更新 [architecture-map.md](./architecture-map.md)。
- 改变 AI 修改流程或文档同步流程时更新 `docs/harness/**`。
- 改变后端瘦身方向时更新 [refactor/backend-refactor-plan.md](./refactor/backend-refactor-plan.md)。
- 文档只记录当前真实行为和明确计划，不把愿景写成已完成能力。

前端组织补充：

- 页面和业务组件默认按功能就近收敛，不为了“分层好看”先抽一层 `Controller`
- 只有当逻辑已形成稳定复用边界、需要跨组件共享，或页面本体已经明显承载不住时，才上提到共享 hook / helper / feature 模块
- 不以固定文件行数作为拆分标准，优先看职责边界、阅读成本和后续维护成本
- 同一功能下的状态、动作和派生值不要散落成大量细碎 props；优先围绕功能边界合并，减少逐层透传

## 依赖方向

推荐依赖链：

```text
renderer -> preload -> IPC -> main/services -> main/domain -> main/storage
                              main/tools ----^             -> main/storage
shared 可被 main / preload / renderer 依赖
```

禁止：

- `renderer` 直接依赖 `main`
- `domain` 依赖 `renderer`
- `storage` 依赖 `tools`
- `shared` 依赖 `main` 或 `renderer`

## 目录职责

### `src/main/bootstrap/`

只放组合入口和生命周期装配。

适合：

- `MainProcessServices`
- 依赖装配
- `warmup / register / dispose` 编排
- 长生命周期对象图创建

不适合：

- 具体业务规则
- SQL
- 工具定义

规则：

- `bootstrap/` 是主进程 runtime object graph 的唯一来源
- `service / domain / storage` 模块默认只导出类，不导出预装配单例
- 应用入口可以实例化 lifecycle owner，但不要从 feature 模块反向导出全局 runtime 实例

### `src/main/services/`

只放按功能分组的应用服务 façade。

推荐结构：

```text
services/
  chat/
    ChatService.ts
    ChatHelper.ts
    utils/
  memory/
    MemoryService.ts
  config/
    ConfigService.ts
```

规则：

- `services/` 下优先使用 feature 目录
- helper 跟着 feature 走
- 总装配入口不再放 `services/` 根目录
- 新增 IPC 注册放 `src/main/ipc/*IpcAdapter.ts`，Service 只暴露可单测方法
- `MemoryService` 这类应用 façade 可以暴露诊断、重建、optimize 入口，但具体维护逻辑必须留在 `domain`

### `src/main/domain/`

只放业务规则和业务编排，不放具体技术实现。

适合：

- 记忆写入策略
- 检索策略
- 记忆维护策略（重建、诊断、repair）
- 工作区读写与代码修改策略
- 任务状态机
- Agent 规划策略

### `src/main/storage/`

只放基础设施实现。

当前推荐结构：

```text
storage/
  config/
    ConfigStore.ts
  core/
    Database.ts
    HttpClient.ts
    PathService.ts
    Schema.ts
  memory/
    EmbeddingService.ts
    MemoryRepository.ts
    MemoryVectorStore.ts
    TextChunker.ts
    utils/
      EmbeddingApiHelper.ts
      MemoryRepositoryHelper.ts
      MemoryVectorHelper.ts
  workspace/
    WorkspaceFileStore.ts
    utils/
      WorkspacePathHelper.ts
      WorkspaceSearchHelper.ts
  migrations/
    MigrationManager.ts
    MigrationTypes.ts
```

约束：

- `Database.ts` 负责结构化数据和事务型元数据（当前为 SQLite）
- `MemoryVectorStore.ts` 负责向量索引、近邻检索和向量库维护（当前为 LanceDB）
- `PathService.ts` 负责 storage 目录定位，作为基础设施依赖注入，不暴露全局路径单例
- `utils/` 下的 helper 默认通过组合入口注入到 store / service，不再依赖聚合单例文件
- 不要再把向量检索写回 `repository` 里做全量内存扫描

### `src/main/tools/`

只放 LLM 可见的工具契约和注册逻辑。

当前推荐结构：

```text
tools/
  ToolBootstrap.ts
  ToolHelper.ts
  ToolRegistry.ts
  ToolTypes.ts
  collections/
    BuiltinTools.ts
    CodingTools.ts
    AgentTools.ts
    MemoryTools.ts
```

规则：

- 工具负责输入 schema、权限声明和 service/domain 调用
- 工具不直接拼 SQL
- 工具不持有长期业务状态

### `src/main/agent/`

只放 Agent Runtime 核心能力。

适合：

- loop
- tool scheduling
- context assembly
- stream / query turn

不适合：

- 存储细节
- UI 逻辑

规则：

- system prompt 不再硬编码成一整段大字符串
- 统一通过 `角色策略引擎（Role Engine）` 产出角色段，再由 `ContextBuilder` 组装
- 角色切换采用 `Router + Role Profile + Policy Engine` 模式
- 角色至少拆成：
  - `chat`：轻量聊天与日常工具
  - `assistant`：一般任务助理
  - `coder`：工作区代码角色
  - `architect`：复杂任务拆解与协作编排
- 角色决定三件事：
  - 当前 system prompt 的角色段
  - 当前可见工具和默认启用分类
  - 是否注入 coding context / recall / strategy
- 角色能力采用白名单，不允许跨角色直接取工具；需要其他能力时应切换到对应角色
- 内建角色必须走显式单向路由图，不允许无边界回退
- 系统默认就是全能力运行时，不再对用户暴露“默认权限 / 完全访问”两种模式
- `architect` 负责拆解和协作编排；`coder` 负责实现；`assistant` 负责一般桌面任务
- 每个角色都应有独立的 role skill（等价于该角色自己的 `skill.md`）
- 自定义角色通过 `SystemConfig.customRoles` 注册或覆盖，不要继续在 `ContextBuilderHelper` 里堆条件分支
- `SystemConfig.customRoles` 的最小结构包括：
  - `id / label / description`
  - `systemPrompt`
  - `skillMarkdown`
  - `toolNames`
  - `activationKeywords`
  - `workspacePolicy`
- 当前成熟实现路线是：
  - `Intent Router`：判断当前问题更适合哪个角色
  - `Role Profile Registry`：定义该角色的 prompt、skill 和工具白名单
  - `Policy Engine`：根据工作区、角色限制和工具开关决定最终可见能力
- 角色路由不要再直接做 `message -> role`，而是优先走：
  - `TaskClassifier`：先把问题归类成 `WorkflowType`
  - `RoleRouter`：再按工作流和严格路由图决定角色
- 角色定义要逐步收口成 `RoleContract`，至少包含：
  - `workflowTypes`
  - `responsibilities`
  - `expectedOutputKind`
  - 以及原有的 prompt / skill / tool whitelist / model preferences
- 架构师派发子任务时，不要再只传 `task + context + tools` 这种松散参数
  - 统一收口成 `DelegationContract`
  - 由它描述目标角色、授权上下文、授权工具、期望产出和是否允许继续委派
- 角色实现默认拆成三层：
  - `RoleRegistry`：内建角色定义、配置覆写、模型偏好链合并
  - `TaskClassifier`：意图识别、工作流分类
  - `RoleRouter`：工作流到角色的严格路由、禁止回退规则
  - `RolePolicy`：工具白名单、工作区要求、分类可见性
- 不再把角色定义、意图路由、工具策略全部堆在单个 `AgentRoleEngine` 文件里
- `Execution Service`：承载独立执行生命周期，不再把复杂状态机都塞进 `ChatService / AgentRunner`
- 会话级运行控制（并发 guard、abort、awaiting_input / awaiting_confirmation 恢复）统一归 `domain/execution`
- execution 记录创建、状态迁移、任务图更新优先收敛到独立 record/task manager（例如 `ExecutionRecordManager`），不要继续堆回 `ExecutionService`
- execution 的等待输入/等待确认交互与 resolver 管理也优先收敛到独立 interaction coordinator（例如 `ExecutionInteractionCoordinator`），不要继续把 Promise/resolver 细节长期堆在 `ExecutionService`
- execution graph 的“下一跳角色”推荐和实际委派校验统一收敛到 execution domain 的 routing coordinator（例如 `ExecutionRoutingCoordinator`），不要再让 `AgentTools`、`RoleRouter` 和 UI 各自重复实现
- execution graph 的“当前推荐执行动作”（例如 `self / delegate / wait / done`）也统一由 execution domain 产出，不要再让 UI 或工具层自行根据 plan 猜下一步
- execution graph 进一步需要产出统一的“执行建议”（例如 `auto-continue / prompt-delegation / wait / completed`），供 UI、工具链和后续自动推进共享，不要在不同层重复翻译推荐动作
- `ChatService` 只负责应用层 handle 方法和流桥接编排，不再维护窗口级运行注册表或注册 IPC
- chat 发送请求的归一化、权限决策、stream/debug bridge 和 execution 调度优先下沉到独立 coordinator（例如 `ChatExecutionCoordinator`），不要继续把这类运行时编排细节堆回 `ChatService`
- 工具可用性判断、分类分组和 overview 投影优先下沉到独立 helper（例如 `ToolRegistryHelper`），不要继续把过滤/分组细节长期堆在 `ToolRegistry`
- 渲染层聊天状态类型与 session/trace 持久化辅助函数优先拆成独立模块（例如 `chatTypes`、`chatSessionState`），不要继续把类型定义、localStorage 和 trace 拼装长期堆在单个 `useChat` 文件里
- 渲染层流式聊天事件（例如 `onDelta / onToolCall / onToolResult / onDebug / onState / onError`）优先下沉到独立的纯函数 helper（例如 `chatStreamState`），不要继续把 session 变换细节长期堆在 `useChat`
- 渲染层发送链（例如 `sendMessage / awaiting-input 恢复 / confirmation resolve / request failure`）优先下沉到独立 action helper（例如 `chatExecutionActions`），不要继续把运行时状态迁移细节长期堆在 `useChat`
- 角色偏好模型只是偏好，不是硬绑定；运行时必须支持 provider / key 不可用时的自动回退
- `AgentRunner` 只保留 loop orchestration：
  - role/runtime 解析
  - turn 执行推进
  - history 维护
  - execution 协调
- system prompt 组装、turn debug payload、reminder 文本判断等上下文细节优先下沉到独立 helper，不要继续堆回 `AgentRunner`
- stream/query 的 turn 主循环优先下沉到独立 loop helper（例如 `AgentStreamLoop`），不要把 while-turn 细节长期堆在 `AgentRunner`
- 子 Agent 的 `query` 路径也优先拆成独立 loop/helper（例如 `AgentQueryLoop`），不要继续把授权上下文、角色解析、query turn 执行堆回 `AgentRunner`
- coding context 检索、结构信号推导、验证建议和 coding memory 持久化优先收敛到独立 coordinator（例如 `AgentCodingContextCoordinator`），不要继续让 `AgentRunner` 直接持有这类数据编排细节

### `src/shared/`

只放真正跨端共享的内容：

- 类型
- 常量
- 错误模型
- Result 模型
- 日志协议
- 纯工具函数

## 渲染层样式变体约定

对 `renderer` 中带有多个视觉变体的组件，默认采用：

```ts
const buttonVariants = cva(styles.base, {
  variants: {
    variant: {
      default: styles.variantDefault,
      secondary: styles.variantSecondary,
    },
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
})
```

约束：

- 只有存在明确变体集合时才使用 `cva`
- `cva` 负责变体矩阵，`StyleUtils.bindCx(styles)` 负责普通状态拼接
- 变体值映射到 CSS Module key，不直接把 Tailwind utility 字符串塞进 `cva`
- 同类组件保持同一套变体命名，例如 `variantDefault / variantSecondary / sizeSm`

## 渲染层设计 Token 约定

`renderer` 的全局设计基线统一放在 `src/renderer/src/index.css`：

- `--ui-font-*`：字号与文本层级
- `--ui-line-*`：行高
- `--ui-radius-*`：圆角
- `--ui-control-height-*`：控件高度
- `--ui-icon-button-*`：图标按钮尺寸
- `--ui-space-*`：页面、卡片、控件内边距

约束：

- 影响多组件一致性的基础值，优先抽成 `--ui-*` token
- 页面和组件尽量消费 token，不重复写大面积固定数值
- 调整整体视觉密度时，优先改 token，不在多个组件里手工微调
- 圆角优先通过 `--ui-radius-*` 在根部一次性收口；除真正的圆形/胶囊控件外，不再散写 `rounded-full` 或固定像素半径
- 已落地页面的视觉语言本身也是约束条件；新增功能默认在现有 token 和控件体系里完成，不随功能改动切换到另一套风格

## 渲染层基础原语约定

`renderer` 默认先搭基础原语，再搭页面。

约定：

- 壳层、页面骨架、工具栏、分组区、滚动区优先使用布局原语，例如 `AppShell / Stack / Inline / ScrollArea`
- 表单控件优先使用统一的 `Button / Input / Textarea / Badge / Panel / Label`
- 需要引入第三方 UI 原语时，优先以本地包装组件的形式落到 `components/ui/`，再通过 `ui/index.ts` 暴露统一出口
- 业务组件按上下文进入 feature 目录，例如 `components/chat/`、`components/debug/`、`components/shell/`
- 每个组件目录提供 `index.ts` 作为 barrel 出口；页面和同层模块优先依赖目录出口，不直接引用叶子文件
- page 级和 shell 级文件禁止直接堆大量原生 `div / span / button` 作为结构实现
- 只有在语义标签确实更合适或组件原语无法覆盖时，才回退到原生标签
- 新页面如果反复出现相同布局模式，先抽新的 layout primitive，再继续写页面
- 在 shell、chat、settings 这些已有稳定区域上加入口时，默认先贴合现有区域样式，不重新设计一套局部视觉规则

## 这轮会话确认下来的 `main` 层默认规则

### 1. 类优先

以下模块默认使用 `class`：

- service
- repository
- runtime orchestrator
- lifecycle owner
- stateful helper

不推荐：

- 对象字面量单例
- `static class`
- 顶层散落函数 + 闭包状态

### 2. 显式依赖注入

依赖必须从外层传入。

推荐：

```ts
class MemoryDomainService {
  constructor(
    private readonly mutationService: MemoryMutationService,
    private readonly queryService: MemoryQueryService,
  ) {}
}
```

不推荐：

```ts
class MemoryDomainService {
  constructor(
    private readonly repository: MemoryRepository = memoryRepository,
  ) {}
}
```

也不推荐：

```ts
let memoryDomainService: MemoryDomainService | null = null

export function getMemoryDomainService(): MemoryDomainService {
  if (!memoryDomainService) memoryDomainService = new MemoryDomainService(...)
  return memoryDomainService
}
```

规则：

- 不用 `getXxxService()` 延迟工厂隐藏依赖
- 不用构造函数默认参数偷偷绑定全局实例
- 统一在 `bootstrap/` 或模块组合入口完成装配

### 3. 主文件只保留主流程

主文件优先保留：

- 对外类
- 生命周期入口
- 主流程编排
- 公开 API

从主文件拆出的内容优先包括：

- 类型
- 常量
- mapper
- 协议转换
- 纯辅助函数
- 只为主流程服务的运行时辅助逻辑

### 4. 不要“一定义一文件”

不要把函数、常量、接口拆成大量漂浮文件。

正确做法是按上下文聚合：

- `ChatHelper.ts`
- `MemoryRepositoryHelper.ts`
- `ToolTypes.ts`
- `MigrationTypes.ts`

不推荐：

- 一个 interface 一个文件
- 一个小函数一个文件
- 一个常量一个文件

### 5. helper 的组织方式

当上下文有较多陪衬逻辑时，使用：

```text
feature/
  XxxService.ts
  XxxHelper.ts
  utils/
    XxxRuntimeHelper.ts
    XxxMessageHelper.ts
```

规则：

- 细粒度 helper 放 `utils/`
- 外层用一个 `XxxHelper.ts` 统一出口
- 主文件只依赖这个统一出口

### 6. 不要保留纯字段搬运式转换

如果一段代码只是把输入对象的字段原样抄到另一个对象里，而且没有：

- 改字段名
- 补默认值
- 做校验
- 做裁剪或归一化
- 做语义分层

那它不应该作为独立 mapper / builder 存在。

推荐做法：

- 优先统一上下文类型，直接传递
- 如果只需要额外补 1 到 2 个字段，使用结构展开，例如 `return { initialMessages, ...signals }`
- 只有当转换本身承载明确语义时，才保留显式 mapper

目标：

- 避免 `buildXxxOptions()` 这类整段字段转抄代码
- 避免新增字段时到处同步样板映射
- 让类型结构本身承担一致性，而不是靠重复搬运维持

补充规则：

- 如果某个 service / domain class 已经结构兼容目标接口，直接把实例注入到使用方
- 不要为了“看起来整齐”再额外包一层逐方法转发的 adapter object
- 只有在权限裁剪、参数重排、结果归一化或能力隔离确实存在时，才保留中间适配层

### 7. 表达式优先直接表达语义

当代码只是表达“有没有”“是否为空”“是否成立”时，优先使用最短、最直接的布尔表达。

推荐：

- `if (items.length) {}`
- `return paths.some((items) => items.length)`
- `if (flag) {}`

不推荐：

- `if (items.length > 0) {}`
- `if (flag === true) {}`
- `if (flag === false) {}`

说明：

- 这条只适用于布尔上下文里的存在性判断
- 如果比较本身承载真实语义，例如阈值、边界、排序，则保留显式比较

### 8. 类型收敛优先短而清楚

当代码明确是在做类型收敛，而不是业务判断时，可以使用更短的写法：

- `!!value` 用于收敛到布尔值
- `+value` 用于收敛到数字

推荐：

- `const isDirty = !!snapshot.modifiedPaths.length`
- `const count = +rawCount`

边界：

- 如果 `+value` 可能让 `NaN`、空字符串、`null`、`undefined` 的语义变得不清楚，则优先使用 `Number(value)` 或更显式的分支
- 如果 `!!value` 会掩盖“空字符串 / 0 / null / undefined”之间的业务差异，则不要简写
- 简洁优先，但不能以牺牲语义清晰为代价

### 9. 避免弱语义文件名

除非真的是稳定领域概念，否则不要新增：

- `Support`
- `Turn`
- `Scoring`
- `Common`
- `Misc`
- `Temp`

命名要表达真实职责，而不是“这里有些东西”。

### 10. `main` 文件名统一

- `src/main/**` 下除 `index.*` 外统一用 `PascalCase.ts`
- 同一上下文内不要大小写混用

## 文件拆分规则

### 什么时候从单文件升级为目录

满足任一条件就应考虑升级：

- 主文件超过约 `150-200` 行且还在增长
- 已经出现两类以上陪衬逻辑
- 有清晰的“主流程 + 协议 + 辅助逻辑”边界
- 未来会继续扩展

### 伴生文件的放置优先级

1. 只服务某个主模块
   放到该模块同目录
2. 被同一上下文多个文件共享
   放到该上下文的 `Helper / Types / Constants / Mapper`
3. 真正跨上下文共享
   再考虑进入 `src/shared/`

### `index.ts` 规则

- 可以作为目录公开出口
- 只做导出，不写业务
- 不要为了形式统一给每个目录都强行加 `index.ts`

## 命名语义

### `XxxService`

应用服务、流程协调、跨 domain/runtime 编排。

### `XxxRepository`

持久化读写入口。

### `XxxHelper`

某个上下文内部的辅助逻辑聚合出口，不承担主业务入口。

### `XxxBootstrap`

初始化、注册、装配入口。

### `XxxRegistry`

注册和查找，不负责业务编排。

### `XxxBuilder`

构造复杂输入，不负责执行副作用。

### `XxxAdapter`

隔离第三方系统、协议或平台差异。

### `XxxManager`

只有在确实承担生命周期管理、多对象协调或全局状态管理时才允许使用。

## 当前文档覆盖检查

本轮会话明确提出的规范，已经全部纳入本文件、[rules.md](./rules.md)、[service-rules.md](./service-rules.md) 或 [renderer-rules.md](./renderer-rules.md)：

- `src/main` 核心模块优先使用 `class`
- 不使用 `static class`
- 不使用 `getXxxService()` 惰性单例工厂
- 不在构造函数默认参数里绑定全局实例
- `src/main/**` 文件统一 `PascalCase.ts`，`index.*` 例外
- `services/` 采用 feature 目录，`bootstrap/` 独立
- helper 使用 `utils/` + `XxxHelper.ts` 聚合
- 函数、常量、接口从主流程文件中拆出，但按上下文合并，不做“一定义一文件”
- 主进程侧 contract 优先跟随所属 feature 或进入 `src/shared/`，不保留无实现、无引用的空协议目录
