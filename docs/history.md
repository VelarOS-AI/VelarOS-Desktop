# VelarOS 发展历史

> 状态：历史总览。本文根据仓库提交历史和现行代码边界整理，不是逐提交 Changelog，也不承担官网营销。

## 为什么需要这份文档

VelarOS 在很短时间内经历了产品形态、会话模型、工具体系和运行时边界的多次重构。只看今天的目录很难理解某些约束为何存在；只看旧方案又容易把已经完成或被否决的设计当成现状。

本文只保留对今天仍有解释力的阶段、转折和结论。详细设计过程保存在 [archive/readme.md](./archive/readme.md) 登记的历史材料中。

## 2026-04-26：内核与桌面产品起点

仓库以“VelarOS Agent OS 内核与桌面验证产品”初始化。第一阶段已经包含 Electron shell、Agent 执行、浏览器运行时和本地工作区的基本边界。

随后几天快速补上：

- 执行诊断与开发控制台；
- 浏览器工作区闭环；
- 模型路由和 provider 适配；
- Workspace Git 摘要、提交控制和基础记忆摘要；
- 浏览器工作区随会话持久化。

这一阶段验证了方向，但也留下了“产品 shell、Agent loop、工具和服务粘在一起”的早期结构。

## 2026-05：从功能堆叠转向项目工作流

五月的主线是让 Agent 面对真实项目，而不是只完成孤立工具调用：

- Workbench 和代码工作区逐步形成；
- Workspace CLI、项目检查协议和代码智能进入设计与实现；
- Git、文件、命令与浏览器被放进可持续的会话流程；
- 全局工具契约开始收敛，减少模型在同义工具之间猜路由；
- 模块文档、工程规则和架构检查逐渐成为长期约束。

此时产生的大量 `docs/superpowers/plans` 与 `specs` 记录了实施过程。它们现在属于历史设计记录，不再是当前代码入口。

## 2026-06 上旬：Agent Runtime 控制面重构

六月初集中解决“Agent 能跑，但策略分散”的问题：

- 把 run plan、tool exposure、verification、reminder 和 recovery 收进 Agent Runtime 控制面；
- 简化工具分类和权限表达，删除旧 ToolOS 兼容层与重复默认值；
- 建立工具批量发现、工具结果压缩和上下文召回机制；
- 增加沙箱执行、取消传播和可观测执行记录；
- 将通用逻辑逐步移入 `packages/agent-runtime`、`packages/model-runtime` 等可复用包。

关键教训是：Agent 的稳定性主要来自确定性 owner、少量清晰入口和可恢复状态，而不是继续增加 prompt 或同义工具。

## 2026-06 中旬：桌面能力进入真实产品面

六月中旬开始，桌面产品不再只验证聊天链路：

- Workbench 持续完善项目编辑和代码智能；
- Computer Use 接入桌面控制和模型可见截图管线；
- “任务”页面、后台任务与 RRULE 定时任务落地；
- 自动记忆开始吸收真实协作反馈，并区分 evidence、feedback 与 reference；
- 浏览器、Workspace、系统工具和执行权限继续收紧。

这使“日常任务、Workbench、浏览器工作区”成为可以在官网展示的三个真实产品面。

## 2026-06 下旬：边界收敛与会话模型重写

六月下旬的重点不是新增入口，而是删除平行真相：

- IPC、renderer、browser runtime 和 agent history 做了安全与职责收敛；
- browser 外部自动化驱动进入统一 runtime；
- Chat 会话从复杂的 container/context 投影改为 Folder + Session/member 模型；
- Workspace 切换、侧边栏层级和持久化沿真实 owner 重写；
- 存储格式推进到版本化迁移，应用保持当前格式读取，旧数据兼容下沉到迁移链。

这一阶段形成两条长期规则：生命周期问题要同时检查写入与恢复；数据兼容由迁移负责，不让产品代码永久背多代格式。

## 2026-07 上旬：浏览器、Workbench 与扩展体系产品化

七月初继续把开发能力变成稳定产品能力：

- `ElectronBrowserRuntime` 拆分为 driver、interaction、screenshot、screencast 等领域部件；
- 浏览器加入 viewport/emulation、性能分析、录屏和更完整的页面操作能力；
- Workbench 的会话隔离、代码补全、变更审阅、项目恢复和独有工具边界持续完善；
- Bundled Skills、插件市场、系统通知和 Hooks 控制面逐步形成；
- 高风险 renderer IPC 请求增加运行时校验；
- Chat、Workbench、Browser 等 surface profile 进一步隔离工具、上下文和 UI 原语。

产品表达也由“一个更大的聊天助手”转向“一个有明确工作空间和接管边界的桌面 Agent 产品”。

## 2026-07-12 至 2026-07-14：摩擦治理、记忆树与 Cloud 边界

这一阶段同时推进三条主线。

第一，Agent 摩擦治理：

- Agent Lab 形成内置 benchmark 练习场；
- 工具 schema、参数钳制、工具发现、结果折叠和召回协议继续单源化；
- 方案模式、Hooks、定时任务和浏览器登录墙等真实路径获得专项验证。

第二，记忆树基础：

- 记忆树产品需求和候选架构经过多轮评审；
- 本地存储迁移加入 Memory Tree Foundation；
- 记忆治理坚持来源、版本、可纠正、可忘记和本地确定性提交。

第三，Desktop / Cloud 边界：

- Cloud 账户成为授权、发布目录和可选托管能力的事实源；
- Desktop 保留本地核心运行时，并支持签名缓存和短时离线授权；
- 官网、Cloud 与 Desktop 的动态路由和发布链路开始独立治理；
- 注册、付款、账单留在 Website / Cloud，Desktop 只负责登录和权益读取。

## 今天的产品与架构结论

经过上述演进和产品层级收口，VelarOS 当前形成了七个清晰事实：

1. VelarOS 的终局是属于个人的 AI 操作系统与完整 AI 应用生态，不是“AI 工作台”。
2. VelarOS Kernel 是不同 AI 应用复用执行、能力、策略、记忆、状态与 API 的共同根基。
3. Desktop 是首款真实产品、桌面 Shell、内核验证产品和 reference product，不是临时 Demo。
4. 系统、项目、Workbench 和浏览器是 Desktop 的主要产品面，不是整个 VelarOS 品牌的边界。
5. Workbench 是 VelarOS 自己的项目工作台，不借用第三方编辑器界面冒充。
6. Agent Runtime、工具、模型、记忆和 Workspace 通过明确 package / owner 边界复用，并逐步下沉 Kernel。
7. Cloud 管账户、授权和发布；Desktop 管本地工作与执行；后续应用通过稳定 Kernel 边界进入生态。

## 反复出现的教训

- UI 症状往往是状态所有权和恢复链问题，不能只改表面。
- 同一个意图必须有一个主入口；同义工具和重复状态会把复杂度推给模型。
- 写入、恢复、取消、确认和回滚必须成对验证。
- Workbench 专属能力不能泄漏到普通 Chat。
- 浏览器和系统能力必须有可见进度、作用域和用户接管点。
- 旧数据进入当前程序前先迁移，不让当前程序长期兼容旧格式。
- 历史计划要保留，但必须退出现行阅读路径。
- 官网只展示真实产品，不用第三方界面、概念图或未来路线代替现状。

## 如何阅读更详细的历史

- [archive/readme.md](./archive/readme.md)：历史计划、评审、审计和旧基线的分类。
- `git log --date=short`：逐提交事实。
- [gotchas.md](./gotchas.md)：仍有防回归价值的具体坑。
- [architecture-map.md](./architecture-map.md)：不要用历史文档推断当前 owner，当前代码路径以架构地图为准。
