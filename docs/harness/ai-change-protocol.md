# AI 修改协议

> 本协议用于约束 AI 在本仓库内进行代码、测试、文档修改。
> 后续自动化、审查脚本或人工 review 都可以按本协议检查改动是否偏离主线。

## 1. 接管

开始修改前必须完成：

- 读通用规则：[../rules.md](../rules.md)。
- 读目标层规则：后端读 [../service-rules.md](../service-rules.md)，前端读 [../renderer-rules.md](../renderer-rules.md)。
- 读对应模块说明：[../modules/readme.md](../modules/readme.md)。
- 读目标文件本身和相邻测试。
- 查看 `git status --short`，识别工作区中已有改动。

不得做：

- 不读文件就凭印象改。
- 为了“顺手整理”移动或删除无关代码。
- 回滚用户或其他 AI 已经留下的非本任务改动。
- 在没有说明的情况下保留新的兼容别名、重复入口或临时桥接层。

## 2. 归属判断

任何实现先判断归属：

| 问题 | 应落层级 |
| --- | --- |
| 跨端协议、事件、常量 | `src/shared/**` |
| Electron IPC 注册、窗口/session 解析 | `src/main/ipc/**`、`src/preload/**` |
| 应用服务编排 | `src/main/services/**` |
| 业务规则、状态机、策略 | `src/main/domain/**` |
| 文件、命令、数据库、向量库等基础设施 | `src/main/storage/**` 或 `src/main/infrastructure/**` |
| LLM 可见工具契约 | `src/main/tools/**` |
| 模型 loop、上下文、角色、工具调度 | `src/main/agent/**` |
| 页面、组件、hooks、渲染状态 | `src/renderer/src/**` |

边界不清时，优先补 domain 或 helper 的明确接口，不把规则塞进 IPC、tool 或 renderer。

## 3. 修改

执行时遵循：

- 保持 `MainProcessComposition` 是主进程对象图唯一装配入口。
- 新增依赖通过构造函数显式注入，不创建隐藏全局实例。
- 工具只保留 schema、权限、可用性和薄调用。
- Service 不注册新 IPC handler；新 IPC 入口放 adapter。
- Domain 不依赖 renderer、ipc、tool。
- Storage 不依赖 service、tool。
- Shared 不依赖 main、renderer。
- 对复杂文件优先按职责拆，不新增横向万能 helper。
- 写代码时同步判断注释需求：复杂分支、权限/安全判断、状态迁移、平台差异、临时桥接和非直觉约束必须留简短 `why` 注释；不要给直白赋值、简单转发或显而易见的 JSX 结构写噪音注释。
- 代码注释不是文档替代品。只要注释承载的是后来者也需要知道的长期规则、限制、坑或删除计划，就必须同步到对应 `docs/**` 文档。

如果必须临时桥接，文档和代码注释要写明：

- 为什么必须桥接。
- 谁负责调用。
- 什么时候移除。
- 后续删除路径。

## 4. 验证

默认验证顺序：

1. `bun run check:architecture`
2. `bun run typecheck`
3. 与改动模块相关的测试
4. 风险较高时跑 `bun test` 或 `bun run check`

测试新增采用风险驱动，不按“每次改动都加测试”执行。新增测试前必须先检查相邻测试是否已有覆盖，优先扩展已有测试文件。只有在改动 public contract、状态机、权限、安全边界、跨层协议、用户可见行为，或修复明确 bug 时，才建议新增或扩展测试。详细规则见 [../modules/testing.md](../modules/testing.md)。

如果无法运行验证，最终说明必须写清楚：

- 未运行的命令。
- 原因。
- 剩余风险。

## 5. 文档同步

代码改变以下任一项时必须同步文档：

- 模块职责或目录职责。
- 主流程、事件流、数据流。
- IPC / shared 类型 / tool schema。
- 状态机、权限策略、调度策略。
- 新增长期限制、踩坑或禁止事项。
- 文件拆分、入口迁移或废弃入口删除。
- 新增或修改了记录长期规则、限制、坑、平台差异或删除路径的代码注释。

具体更新哪份文档见 [documentation-sync.md](./documentation-sync.md)。

## 6. 最终汇报

最终回复应包含：

- 改了什么。
- 影响哪些模块。
- 跑了哪些验证。
- 未完成或仍有风险的部分。

不要把完整文档内容粘回聊天里；用户和 AI 可以直接读仓库内文档。
