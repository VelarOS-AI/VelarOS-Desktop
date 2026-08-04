# 文档同步协议

> 本文件回答“改了代码以后，应该同步哪份文档”。

## 必须同步的触发条件

只要出现以下变化，就必须更新文档：

- 入口文件变化。
- 主调用链变化。
- 模块职责边界变化。
- 新增或删除 public API、IPC channel、shared DTO、tool schema。
- 新增状态机状态、事件类型、权限规则、调度规则。
- 新增需要后来者知道的坑、限制、平台差异。
- 拆分或合并大文件。
- 删除 deprecated / legacy / compatibility 入口。
- 新增或修改代码注释，且注释内容描述长期规则、限制、平台差异、非直觉坑或后续删除路径。

## 文档路由表

| 变化 | 更新文档 |
| --- | --- |
| **内核/产品边界判决**（某能力归谁、某接口能不能动） | `docs/kernel-contract.md`（**新判决必须先并入它再落地**） |
| **扩展点 / mod 轴 / 插件市场 / 设置贡献** | `docs/mod-architecture-blueprint.md` + `docs/desktop-agent-mod-wiring.md` |
| **包归属、仓拓扑、发布节奏** | `docs/ecosystem-repo-topology.md` + `docs/package-extraction-map.md` |
| 写码风格判决、门的口径 | `docs/code-standard.md`（分层细则再落 rules / js-ts-code-style / service-rules / renderer-rules） |
| 所有层都要遵守的新硬规则 | `docs/rules.md` |
| main / preload / IPC / shared 边界规则 | `docs/service-rules.md` |
| renderer 日常命令、别名、持久化摘要 | `docs/frontend-development.md` |
| renderer 组件、hooks、样式规则 | `docs/renderer-rules.md`、`docs/frontend/css-standard.md` |
| 工程组织、目录职责、分层原则 | `docs/engineering.md` |
| 当前真实主路径 | `docs/architecture-map.md` |
| AI 修改流程、上下文恢复、防偏离规则 | `docs/harness/*.md` |
| 某个代码模块行为变化 | `docs/modules/<module>.md`（**必须同时挂进 `docs/modules/readme.md`**，有机械门） |
| 已解决的非直觉问题 | `docs/gotchas.md` |
| 产品定位或路线变化 | `docs/product.md`、`docs/kernel-evolution-plan.md` |
| 专题功能行为变化 | 对应专题文档，例如 `chat-session-persistence.md` |
| **新建了一份文档** | 必须同时挂进 `docs/readme.md` 索引，并写清"什么时候该读它" |

> **不要往历史档里写新内容**：`docs/refactor/**`、`docs/superpowers/**`、`docs/maintenance/**` 与
> `docs/archive/readme.md` 登记的点状归档文档都是**历史材料**，只解释过去，不承接新判决。

## 不需要同步的情况

以下通常不需要更新文档：

- 纯格式化。
- 变量名局部优化，未改变职责。
- 单个 bug fix，行为与既有文档一致。
- 门禁断言补强（check 链 / agent-lab 真实任务审计），未改变模块行为。
- UI 文案微调，未改变交互规则。
- 只解释局部算法、局部分支或临时变量含义的短注释，且不形成长期规则。

## 模块文档更新要求

更新 `docs/modules/*.md` 时至少检查：

- `入口文件` 是否仍准确。
- `职责` 是否仍准确。
- `不负责` 是否需要补充。
- `主流程` 是否改变。
- `扩展点` 是否改变。
- `验证入口` 是否仍准确（本仓无单测层，验证 = check 链检查或 agent-lab 真实任务/单案例）。
- `文档同步触发点` 是否覆盖本次变化。

新增模块时复制 [module-doc-template.md](./module-doc-template.md) 的结构。

## 上下文交接

大改动完成后，如果不能一次性做完，要在对应模块文档或 refactor 文档中留下：

- 已完成。
- 未完成。
- 下一步入口文件。
- 推荐验证命令。
- 风险点。

这比在聊天里解释更可靠，因为后续 AI 可以直接从仓库恢复上下文。
