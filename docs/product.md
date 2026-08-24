# VelarOS 产品说明

> 状态：现行产品与生态基线。本文同时定义 VelarOS 的终局、VelarOS Kernel 的角色，
> 以及当前首款产品 VelarOS Desktop 的真实边界。技术实现见
> [architecture-map.md](./architecture-map.md)，内核演进路线见
> [kernel-evolution-plan.md](./kernel-evolution-plan.md)，发展过程见 [history.md](./history.md)。

## 核心定位

**VelarOS 是属于个人的 AI 操作系统，也是围绕 VelarOS Kernel 生长的 AI 应用生态。**

VelarOS 不是一个“AI 工作台”的名字，也不由某个桌面界面、聊天框、Workbench 或模型定义。
它要提供一套共同的系统根基，让执行、能力、记忆、权限、上下文、状态与产物可以被不同 AI
应用复用，并让这些应用最终共同服务于用户自己的长期数字环境。

## 产品层级

### VelarOS

VelarOS 是完整品牌、个人 AI 操作系统与应用生态。它面向最终用户提供连续、可控、可扩展的
AI 系统，也面向应用开发者提供构建不同 AI 产品的共同根基。

### VelarOS Kernel

VelarOS Kernel 是生态的共享内核。它的目标不是只支撑一款桌面软件，而是让不同 AI 应用可以
快速获得并复用以下系统能力：

- Agent execution、长任务生命周期、恢复与可观测性。
- Capability provider、工具发现、作用域与扩展机制。
- Policy、权限决策、用户确认与审计。
- Memory、Knowledge、上下文治理与长期状态。
- 统一的 session、artifact、event stream、API 与 SDK。

内核最终应支持 headless 运行，并通过稳定接口服务 Desktop、后续独立应用、插件与其他产品
Shell。上层产品不应复制一套平行的执行、记忆或权限系统。

### VelarOS Desktop

VelarOS Desktop 是第一款基于 VelarOS Kernel 构建的产品，也是当前用户能够直接使用的个人 AI
操作系统 Shell、内核验证产品和 reference product。

Desktop 必须被当作真实产品认真建设，但它不是 VelarOS 的最终边界。它当前通过系统、项目与
浏览器等工作空间验证真实任务、执行状态、能力接入、上下文连续性和用户控制；验证成熟的通用
能力应回流 Kernel，而不是永远只留在 Desktop 内部。

### AI 应用生态

未来不同 AI 应用可以基于 VelarOS Kernel 构建自己的产品形态、交互、领域能力和策略。Skills、
插件、Capability Provider、独立应用与新的产品 Shell 都是生态的生长方式。

生态不是“给 Desktop 多装几个插件”的同义词。真正的目标是让多个 AI 应用共享同一套可信内核，
同时保持各自清晰的产品边界。

## 面向谁

### 个人用户

- 希望拥有连续记忆、真实执行能力与长期上下文，而不是每次从零开始聊天的用户。
- 需要 AI 理解本机文件、真实项目、网页和日常事务，同时保留确认、纠正和接管权的用户。
- 希望自行选择模型服务、本地模型或托管路径，而不是被单一模型供应商锁定的用户。

### AI 应用构建者

- 希望快速构建不同 AI 应用，而不是重复开发 Agent loop、工具系统、权限、记忆和恢复机制的团队。
- 需要通过稳定 API、SDK 和 provider 机制接入领域能力的开发者。
- 希望产品之间共享可信系统能力，但不共享混乱 UI 与业务耦合的生态参与者。

## VelarOS Desktop 当前产品面

以下内容描述首款产品的现状，不是 VelarOS 品牌的全部定义。

### 1. 系统与日常任务

系统工作区和任务页承接本机事务、临时待办、定时任务与需要持续运行的后台工作。用户可以查看
执行状态、结果和后续动作；需要确认的高风险能力受明确策略约束。

### 2. 项目工作区与 Workbench

项目工作区把会话绑定到真实项目目录。需要完整项目窗口时，用户可以进入 VelarOS 自己的
Workbench，使用文件树、多文件编辑、代码智能、终端、Git、Diff、变更历史与 AI 变更审阅。

Workbench 是 Desktop 的重要产品面，但不是 VelarOS 的品牌定义，也不是第三方 IDE 的换皮。
官网截图必须使用真实 VelarOS 界面。

### 3. 浏览器工作区

浏览器页面、操作过程和对话上下文在同一界面内协作。Agent 可以按用户要求读取页面、提取
结构化内容、截图并执行步骤；遇到登录、付款、授权或其他关键动作时，控制权回到用户。

不要把它宣传为“全自动替用户处理所有网站”或“绕过网站限制”的工具。

## 跨产品系统能力

### 执行、状态与恢复

对话不是孤立的一次问答。任务、工具执行、确认、变更、结果和下一步应拥有统一生命周期；在
产品与会话恢复后，不要求用户从头交代。能够跨产品复用的状态模型应属于 Kernel。

### 上下文与记忆

VelarOS 的上下文系统服务于“持续理解和继续工作”，而不是无限堆积聊天记录。长期记忆强调
来源、可纠正、可忘记和用户所有权。记忆树是个人 AI 操作系统的重要方向，但官网只能区分
已经发布的能力与明确标注的演进目标。

### 模型选择权

模型是可替换的系统资源，不是 VelarOS 品牌能力的同义词。产品保留三条路径：

- 用户自己的 API Key 和兼容模型服务。
- 用户设备上的本地模型。
- 可选的 Velar 托管模型额度。

用户自带凭据保存在设备安全存储中。官网不得把 VelarOS 描述为裸模型 API 转售平台，也不得
暗示软件免费就自动包含无限模型用量。

### Skills、插件与 Capability Provider

Skills 提供可复用的做事方法，插件和 Capability Provider 接入新的工具与领域能力。它们既可以
扩展 Desktop，也可以服务未来基于 Kernel 构建的其他应用。扩展必须拥有清晰来源、权限、作用域、
生命周期和结果回收边界。

## 系统边界

### VelarOS Kernel 负责

- 产品无关的执行、状态、能力、策略、记忆与 API 契约。
- 跨产品可复用的生命周期、审计、恢复和扩展机制。
- 允许产品 Shell 收窄体验与策略，但不允许绕过内核安全边界。

### VelarOS Desktop 负责

- 当前个人 AI 操作系统的桌面 Shell 与真实用户体验。
- 本地工作空间、Workbench、浏览器、系统能力和结果呈现。
- 使用 Kernel API 组合产品体验，并把通用问题回流内核。

### VelarOS Cloud 与 Website 负责

- 账户、设备、发布目录、官网、问题反馈，以及后台逐账号授权的 Velar 模型服务。
- 需要服务端统一执行的安全策略、目录、官方身份与运营能力。

VelarOS **永久免费**，本体、内核与全部基础功能都不收费，也不存在付费墙、订阅、充值或付费资格。
普通用户使用自己的 API Key 或本地模型；Velar 模型服务只对后台明确授权的账号开放，官方人员或
管理员身份本身不等于授权。获授权用户只选择 Free / Lite / Balance / Pro / Extra 五个档位，
`embedding` 与真实上游模型不会进入用户选择器。官网永久展示 VelarOS Platform 的开源进度：普通注册用户数
严格超过 10,000 时开放对应仓库；管理员与官方人员不计入，达标后进度与感谢文案继续保留并附仓库链接。

Cloud 不应吸收本地编辑器、浏览器运行时、文件执行或本地记忆的职责；Desktop 也不应自行实现
注册、反馈或服务端权限真相。

## 对外表达规则

### 品牌层应该说

- “VelarOS 是属于个人的 AI 操作系统。”
- “以 VelarOS Kernel 为共同内核，快速构建不同的 AI 应用。”
- “VelarOS Desktop 是首款基于这套内核构建的产品。”
- “执行、记忆、能力与安全边界可以在生态中持续复用。”
- “从 Desktop 开始，逐步生长为完整的个人 AI 应用生态。”

### Desktop 能力层应该说

- “系统、项目与浏览器工作区承接不同类型的真实任务。”
- “AI 修改可以先审阅，再决定是否应用。”
- “浏览器操作过程可见，关键步骤由你接手。”
- “支持自有密钥、本地模型与可选托管路径。”

### 永久免费与模型边界应该说

- “VelarOS 永久免费，下载即用。”
- “普通用户使用自带密钥或本地模型。”
- “Velar 模型仅对后台明确授权的账号开放，授权用户只选择五个档位。”
- “普通注册用户数严格超过 10,000 时，VelarOS Platform 将开放源代码。”

### 不应该说

- 把 VelarOS 定义成“AI 工作台”“桌面 Agent 工具”或三个工作区的集合。
- 把 Workbench、聊天或某个模型写成 VelarOS 的全部产品定位。
- 宣称尚未完成的生态应用、跨设备能力或 Kernel API 已经全面发布。
- “AI 已经接管整个电脑”“完全自动完成所有网站操作”。
- “兼容或内置某个第三方 IDE”，除非是明确、真实、可验证的集成说明。
- “购买 VelarOS”“软件授权费”“买断”“订阅后才能使用”这类把软件本体商品化的表述。
- 暗示下载或使用 VelarOS 本体需要付费、需要许可证或按席位收费。
- 把 Velar 模型说成未获后台授权的用户可以申请、购买或使用的服务。

## 官网叙事顺序

官网首页按以下层级表达：

1. VelarOS 正在打造属于个人的 AI 操作系统。
2. VelarOS Kernel 是不同 AI 应用复用的共同内核。
3. VelarOS Desktop 是当前可下载的首款产品和 reference product。
4. 用真实界面展示 Desktop 当前的系统、项目、Workbench 与浏览器能力。
5. 说明 Skills、插件、Capability Provider 和后续 AI 应用如何形成生态。
6. 说明模型选择权、安全边界、永久免费与 VelarOS Platform 开源进度。

愿景必须明确，但未来能力不能伪装成已经交付的功能。正确做法是同时说清“我们在打造什么”与
“用户今天能使用什么”，而不是为了避免过度承诺而把品牌降维成工具。

## 产品决策顺序

新增能力时按以下顺序判断：

1. 它属于 Kernel、Desktop、Cloud/Website，还是一个独立上层 AI 应用？
2. 它解决的真实任务是什么，能否成为不同应用复用的系统能力？
3. 如果属于 Kernel，runtime、capability、state、policy、memory 与 API owner 是否清楚？
4. 如果属于产品 Shell，是否通过稳定内核边界组合，而不是复制平行机制？
5. 用户是否看得见状态，能否停止、纠正、审阅或接管？
6. 它是否已稳定到可以作为当前能力对外表达，还是应明确标注为生态方向？

## 相关文档

- [kernel-evolution-plan.md](./kernel-evolution-plan.md)：VelarOS Kernel 与生态演进主路线。
- [history.md](./history.md)：产品与技术发展历史。
- [architecture-map.md](./architecture-map.md)：当前真实运行路径。
- [workbench-product-architecture.md](./workbench-product-architecture.md)：Workbench 与 Desktop 的产品边界。
- [brand.md](./brand.md)：名称、语气和官网表达。
- [design-principles.md](./design-principles.md)：机制收敛原则。
