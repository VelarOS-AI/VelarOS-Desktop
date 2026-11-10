# Team 模式架构

VelarOS Desktop 提供 Team 与 Manual 两种工作组织方式，共用工作台、工作会话和执行内核。Team 面向持续协作的复杂工作，Manual 保留日常、项目和浏览器三个轻量入口。Team 是长期组织，一次任务结束后仍保留成员、规范、任务记录和工作会话。

主线职责是：**Team 组织工作，Person 执行任务，Workbench 承载交互与资源，Feature 提供工具和技能。** 组织模型属于 Desktop；Platform 提供通用执行内核与能力端口，UI 提供受控展示组件。

## 总体关系

```mermaid
flowchart TB
  U["用户"]
  U -->|创建团队| T["长期 Team<br/>成员引用 · 团队规范 · 默认资源值 · Task"]
  U --> M["Manual<br/>会话组 · 三类工作区预设"]
  U --> L["Team Leader<br/>需求 · 人员安排 · 任务组织 · 验收"]
  T -->|规范 Leader 会话| L
  L <-->|查询 / 新建 / 复用| C["人才库<br/>身份模板 · 已有 Person"]
  C --> P["Person<br/>稳定身份 · 不可变创建配置"]
  T -->|成员关系| P
  L -->|创建 / 指派 / 派发 / 验收| Q["Task<br/>目标 · 依赖 · 验收标准 · 产物引用"]
  T --> Q
  Q -->|独立派发| S["工作会话 ChatSession<br/>固定人员 · Task · 初始资源绑定"]
  P --> S
  L --> LS["Leader 工作会话<br/>独立日常目录"]
  M --> MS["Manual 工作会话<br/>可选 Person"]
  P <-->|账号与 Person ID| MEM["记忆适配层<br/>本地 / Mem0 Cloud"]

  S --> R["统一 ConversationRuntime / Platform<br/>模型 · 上下文 · 执行 · 取消"]
  LS --> R
  MS --> R
  S --> W
  LS --> W
  MS --> W

  subgraph WB["内部 Workbench 模块"]
    W["ExecutionWorkbench<br/>对话列 · 资源舞台 · 调试区域"]
    W --> F["文件 / Project 视图"]
    W --> B["Browser 视图"]
  end

  R -->|授权端口| FE["Feature<br/>工具合同 · Skill · npm 环境"]
  R --> E["持久输入与实际执行事件"]
  E --> H["renderer 唯一消息投影<br/>chatStore → ChatStateStore"]
  E -->|真实收场回执| Q
  Q -->|查询结果与产物| L
```

Team 不复用 ChatFolder。成员关系引用 Person，工作会话引用具体执行主体；同一 Person 可参与多个 Team，也可在多个工作会话中执行任务。Manual 普通工作区使用 `personId: null`，无需创建 Person。

## 领域模型与唯一真源

| 概念 | 当前职责与所有者 |
| --- | --- |
| ChatFolder | Manual 会话分组及当前成员选择，由 folder 注册表保存。 |
| Team | 长期组织聚合，由 TeamStore 保存成员、规范、任务和规范会话描述。 |
| Leader | Team 内的组织角色，绑定该 Team 的 Leader Person 与规范 Leader 会话。组织权限不写入 Person 的通用工具配置。 |
| 身份模板 | 保存名称、描述、分类路径、技能标签和 PersonConfiguration，按版本更新，初始目录为空。 |
| Person | PeopleStore 保存的独立 UUID、姓名和创建配置快照。已有 Person 不随模板更新而改变。 |
| TeamMember | Team 与 Person 的关系及团队职责，不复制人员配置或记忆。 |
| Task | 目标、材料引用、负责人、依赖、验收标准、组织阶段、派发回执和结果，由 TeamStore 保存。 |
| WorkbenchBinding | `space`、`workspaceRoot`、`browserSiteUrl` 组成的资源值。Team 保存任务默认值，各规范会话保存创建时快照；没有独立 Workspace 实体或存储系统。 |
| ChatSession | Manual 与 Team 共用的工作会话。Team 会话的 `folderId` 为 `null`，归属由 TeamStore 的规范描述确定。 |
| Run | 既有 Runtime 的真实执行过程。活动状态、交互、取消和上下文归 Runtime，不另建 TeamRuntime 或 TaskRun。 |
| Workbench | 共用执行视图及内部资源模块宿主，不持有组织关系或个人记忆。 |
| Feature | 统一安装与管理的工具扩展，提供技术合同、Skill 和依赖环境；专业职责来自人员配置，团队约束来自团队规范。 |

TeamStore 是组织与任务事实的唯一来源。renderer 的团队目录是查询缓存，`executionSelection` 只引用 Team 与 sessionId；会话消息和执行展示使用 chatStore 中的同一份缓存。Task 不复制实时 Run 状态，运行结束与验收通过分别记录。

## 人才库与人员生命周期

人才库管理身份模板与已创建 Person。模板目录初始为空，模板通过通用表单创建和版本化更新，产品不预设职业、角色或管理风格。分类路径与技能标签用于描述和匹配人才，不自动形成部门或汇报层级。

People 提供人员与模板两个目录。模板表单编辑职责说明、偏好、分类、技能标签、工具声明和默认 Feature 引用；Feature 选择复用已有安装目录和能力管理，不另建技能安装器。自定义模板更新要求匹配当前版本，修改只影响之后创建的人员。

人员实例由稳定身份、初始配置、可用技能以及持续积累的个人记忆共同组成。身份模板提供职责、偏好和默认能力的初始化配置；Skill 提供可复用、可版本化的工作方法；个人记忆保存执行中形成的经验、偏好和判断依据。模型、运行上下文及工具调用仍由 Runtime 和授权端口提供，不随人员复制一套执行内核。

个人知识与共享资料分别归属：人员保留经验及其来源，项目事实、团队决策和产物由项目文件、团队规范与 Task 引用持有。记忆内容不授予工具权限，也不自动修改人员配置或已安装 Skill。当前人员配置保持只读，经验通过所选记忆提供方持续积累；当前没有将经验自动发布为 Skill 的机制。

当前支持以下人员操作：

- **新建**：从已保存模板创建 Person，保存模板版本及独立配置快照。
- **复用**：将已有 Person 加入 Team，继续使用其个人经验，同时创建独立工作会话。
- **配置副本**：生成新 Person UUID，复制源人员的配置快照和模板来源；新人员使用独立且初始为空的记忆主体。

当前不开放经验复制。配置副本不读取或复制记忆，不能表示为已复制项目经验；本产品尚未接入可验证的完整经验复制链路。

## Team 创建与组织工具

Team 由用户页面入口创建，Leader 从人才库中的既有人员选择。模板与人员创建统一在 People 管理，空目录提供对应入口。人员的专业侧重、协作方式和偏好由所选模板决定；任意模板创建的人员均可担任 Leader，组织权限来自 Team 的角色与规范会话，不依据模板名称或分类授予。

TeamService 一次保存 Team 内的 Leader 成员关系与规范 Leader 会话。人员创建与 Team 保存分别持有自己的存储提交；创建团队失败时，已创建人员仍在人才库中，可再次选择复用。

Leader 使用独立日常工作目录，Team 的默认项目资源用于成员任务。Leader 通过 `velaros:team` 查询人才、新建或复用成员、更新规范、创建任务、指派负责人、派发、等待结果及验收。该工具只管理来源规范会话所属 Team，不提供创建其他 Team 的操作。

任务人员只取得团队查询与本次结果提交操作。组织工具的声明和输入合同由公开 ScriptContractCompiler 生成，业务输入仍经领域规则校验；模型不能填写其他 teamId 扩大作用域。

临时 child worker 继承 Person 身份说明、偏好、Feature 技术说明及团队规范，继续作为当前人员执行中的子任务。它不获得 `velaros:team` 模块，也不成为新的 Person 或 Team 成员。

## 任务执行与验收

1. 用户向 Leader 提出需求，Leader 明确目标、范围和验收标准。
2. Leader 查询人才库，创建或复用人员，并建立团队成员关系。
3. Leader 登记 Task、负责人、材料引用与依赖；依赖验收通过后可派发。
4. TeamService 先保存规范工作会话及稳定的 inputMessageId。TeamExecutionService 将完整任务输入写入现有 StreamRecoveryStore，再调用同一个 Runtime。
5. 派发在真实准入后返回；人员在独立工作会话内完成任务，Leader 可继续处理其他组织工作，随后通过 `waitForTask` 等待指定派发的真实收场与保存结果。等待可取消，不撤销已准入的人员工作。
6. 人员在运行中调用 `submitTaskResult`，提交说明与文件或网址引用。结果提交不代表执行结束。
7. 真实执行完成且存在对应结果时，Task 进入 review；Leader 根据产物及检查结果决定接受或修订。

Task 的组织阶段为 `open`、`review`、`accepted`、`cancelled`。实际完成、失败、取消、等待或中断由派发回执记录。失败运行可保留已提交材料供查看，但不能据此验收通过。验收通过可不填写意见，要求修订须说明原因。

每次显式派发建立新的工作会话，Task 通过派发引用保留多次尝试。取消沿用 Runtime 的真实取消入口；Team 归档改变组织可见性，已准入工作仍可提交结果并保存收场事实。

Team 调度只对同一显式项目目录的任务顺序派发，不同目录可以并行。Manual 保持原有执行方式；该队列不提供跨模式目录占用锁、外部进程隔离、独立工作副本或合并系统。

## 统一工作台与前端组织

主导航提供 Teams、Workspaces、People，以及后台进程和设置等入口。Teams 的工作、任务、成员三个视图分别承载执行、业务任务和人员关系；Workspaces 保留会话组及日常、项目、浏览器预设。后台进程页管理真实命令进程，与 Team 业务 Task 分开。

Manual 的 ChatPage 与 Teams 的工作视图复用 ExecutionWorkbench。文件与浏览器通过内部 WorkbenchStageModule 装配到同一对话列、资源舞台和调试区域，并复用既有 shell contribution。切换资源视图保留编辑草稿和受控页面，不改变执行主体、固定目录或运行状态。

WorkbenchStageModule 当前是产品内部视图合同，只描述模块身份、标题、活动状态和内容。Feature 的安装与工具授权沿用既有体系；当前没有对外 Workbench UI 扩展 SDK，也没有由任意外部 Feature 注册整套工作台的接口。

资源预设提供初始绑定、默认模块与工具技术说明。人员职责和专业方法来自 Person 配置，团队规范来自 Team，具体目标和验收标准来自 Task。加载浏览器或项目模块不改变人员身份。

## 持久化、恢复与记忆

TeamStore 按账号保存团队聚合。规范会话描述先于任务输入落盘，冷启动先发现这些描述，再恢复对应聊天快照和流日志；不会从孤儿会话推测 Team，也不会伪造 folder 成员。

任务输入与执行输出共用 StreamRecoveryStore。renderer 负责唯一消息投影，ChatStateStore 继续保存会话 manifest、时间线、载荷与子线程；快照成功后才确认恢复序号。主进程不与 renderer 并行改写完整转录。同步保存使用由 Team 目录和变更通知维护的规范描述索引，校验人员及资源归属，不从快照反向改写 Team。

应用存活期间可后台执行，离开页面不取消工作。应用退出先关闭 Team 新执行入口，再停止 Runtime、排空派发与结算回执，最后关闭窗口、历史写入和恢复日志。重启将上一进程未收场的派发记为中断，不自动重新投递不确定输入。

个人记忆按账号与 Person ID 归属，同一人员跨 Team 复用同一主体。设置选择本地无向量提供方或 Mem0 Cloud，每次运行固定一个绑定；故障跳过该记忆操作，不切换提供方、混读、双写或补写。团队规范、Task 材料、消息与运行记录各归所属系统，不复制到另一套团队记忆库。
