# 工作区、人员会话与资源环境

用户可直接创建系统、项目、浏览器工作区，也可通过 People 选择人员开始工作。会话组复用 folder，可以同时组织普通工作区和人员会话；同一 Person 可在多个团队工作。普通工作区显式保存 `personId: null`，人员会话保存 UUID，未创建占位不持久化。两种真实会话的执行身份在创建后均不能换绑。

人员保存创建时的身份、偏好、工具声明和默认 Feature 引用快照，模板更新不修改已有人员。各会话的消息、Platform context、运行状态与执行目录相互独立；同一账号下的 Person 跨团队共享长期记忆，记忆合同见 [人员长期记忆](memory.md)。

## 执行环境与资源视图

主会话和默认子任务共用本次装配的 Node/npm、执行协议和授权边界。`WorkspaceSession` 根据人员配置、实际资源端口及空间描述显式装配能力；Platform 基础包不依据某个领域模块的存在推导人员身份或产品任务规则。

执行目录由首次运行前选择的项目根或受管默认目录确定，首次绑定后固定。Node 的 cwd、账号、可选人员与会话身份共同参与持久绑定，不能通过切换文件或页面展示改变执行目录。需要另一执行目录时，应为该人员创建新的工作会话。

执行视图（ExecutionView）承载当前会话的聊天、文件、浏览器和产物展示。当前实现复用 `ChatPage`、`ExecutionResourcesControl` 与现有 Stage，没有独立的视图持久化实体。资源控件操作现有会话，不创建另一人员成员；关闭视图不取消后台运行，取消由显式执行控制完成。

文件导航先核验当前人员会话对目标根的读取权限，再将目标根交给 Stage 展示。跨根预览不写 Main 活动根，也不修改会话的 `rootPath`、`space`、`workspaceVersion` 或执行身份。打开请求消费后保留当前预览根，会话切换清除预览；迟到读取和旧消费回执不能覆盖当前请求。

## 底层资源空间

`src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts` 仍是空间描述的唯一来源。`environment: { instructions, modules }` 提供资源操作说明和默认模块，`defaultSkills` 提供内部默认能力；当前目录、页面和运行状态作为事实输入，不拼进固定身份说明。

| 空间 | 绑定 | 职责 |
| --- | --- | --- |
| `system` | `none` | 本机事务与会话受管目录，文件查看沿用本机权限 |
| `project` | `root` | 已授权项目根、项目事务、代码查询和文件舞台 |
| `browser` | `site` | 当前页面与站点资源，内部默认 browser 能力 |

三种普通工作区入口根据空间描述的绑定语义选择目录或站点；人员工作仍可在开始执行前选择资源。三种空间保留各自的资源绑定和授权语义。空间、目录或站点相同不代表人员相同，也不作为工作会话去重条件。描述中的 `memoryScope` 不决定人员长期记忆的范围。

`spaceRegistry.register(descriptor)` 是内部可信空间描述装配入口，返回幂等释放函数；它不接管人员创建、Feature 安装、权限或运行资源。描述仍包含稳定 id、展示元数据、绑定形态和环境声明。`defaultForBinding` 描述资源推断默认项，`showInLauncher` 直接控制普通工作区启动页的可见项；People 入口保持独立。不向外部开放人物模板或自定义空间产品接口。

## 默认能力与按需加载

普通工作区使用空间描述中的默认模块与能力，不创建隐式 Person。人员的 `configuration.capabilities` 保存 Feature id，`configuration.tools` 声明默认工具。主进程在运行装配时核对引用是否已安装且启用，取得实际 generation 与 grants，再组合空间内部默认项；缺少必需能力时明确失败。人员快照不复制实现、依赖目录或安装状态。

已启用能力按 `implicit` 策略进入发现目录，未允许自动发现的能力需要由人员默认引用明确纳入。模型按需加载 Skill 正文与专项依赖；一次程序使用固定环境，新加载依赖从后续程序执行生效。聊天输入、草稿和队列不保存人工 Feature 选择。

工具声明与能力引用不等于实际授权。项目操作需要已授权根，浏览器操作需要当前页面绑定，宿主 SDK 的每次派生调用仍核验模块、效果、模式和取消信号。前台与后台程序通过租约持有其真实资源，视图开关不改变资源所有权。

## 代码边界

基础 Runtime、模型与上下文仅从 `@velaros-ai/velaros` 的公开入口消费；领域能力从 `@velaros-ai/capabilities` 公开入口装配。Desktop 持有 Person、团队、会话和资源绑定，UI 仅接收展示合同与回调，不管理产品状态。

相关实现位于 `features/workspace/`、`features/people/`、`WorkspaceSession`、`ConversationRuntime` 和空间描述表；运行环境与资源授权的测试按镜像路径放在 `tests/`。验证命令及范围遵循 [开发约定](development.md)。
