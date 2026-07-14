# AI 生成记忆模板规范 v1

> 状态：待删除的历史字段规范，仅用于理解当前旧代码；新的系统重构不得把本文当作目标架构，也不需要兼容本文的数据格式。
> 目标架构以 [VelarOS 记忆树产品愿景与重构架构](./memory-tree-product-architecture.md) 为准。当前代码的 `MemoryKinds` 是 `fact / preference / feedback / reference / procedure`，scope 与 type 正交；本文早期使用的 `session / task / project / user` kind 仅保留为历史设计记录，后续实现不得复活。

## 背景结论

当前项目已经具备记忆基础能力：`MemoryRecord`、`MemoryKinds`、SQLite/LanceDB 索引、QA 自动沉淀、模型清洗、自动合并、归档与 `memoryPromotion` 沉淀状态。

但现状更像“字段契约 + 提示词约束”，还不是一套完整的 AI 生成记忆模板规范。主要缺口是：缺少统一的记忆分类、写入门槛、证据/来源、置信度、敏感信息分级、生命周期和合并策略字段。

本规范基于现有实现设计，要求兼容当前 `MemoryUpsertInput`：

- 顶层仍只写入 `kind`、`title`、`summary`、`content`、`source`、`tags`、`metadata`。
- 结构化扩展字段全部进入 `metadata`。
- `workspaceRoot`、`taskKey` 继续保留在 `metadata` 顶层，因为当前检索过滤依赖这两个顶层键。

## 参考原则

- OpenAI ChatGPT Memory 将“已保存记忆”和“历史引用”区分开，并强调用户可查看、删除、关闭记忆；同时说明记忆适合高层偏好与细节，不适合保存精确模板或大段原文。
- Claude Memory Tool 使用持久化 memory directory，并要求任务开始前检查记忆、工作中持续记录进展，同时建议控制文件大小、分页读取和定期清理过期记忆。
- LangGraph 将长期记忆分为 semantic、episodic、procedural：事实/概念、经历/案例、规则/流程。
- LlamaIndex Memory 同时处理短期消息和长期 memory blocks，并用 token budget 与 priority 控制注入。
- Mem0 把记忆拆成 conversation、session、user、organizational 层，并强调 capture、promote、retrieve 流程及避免保存 secrets/未脱敏 PII。
- Zep 以 session message 写入、用户知识图谱沉淀、context string 召回为主；同时建议调用 LLM 时保留最近 4-6 条原始消息补足短期上下文。

## 记忆分层

| 项目 kind | 作用域          | 典型内容                                 | 生命周期             | 必填范围字段               |
| --------- | --------------- | ---------------------------------------- | -------------------- | -------------------------- |
| `session` | 当前会话        | 阶段性进展、一次调试上下文、短期确认事项 | 默认短期，可自动归档 | `sessionId`                |
| `task`    | 具体任务        | 任务目标、关键决策、已验证路径、待办状态 | 任务结束后复盘或沉淀 | `workspaceRoot`、`taskKey` |
| `project` | 当前工作区/项目 | 架构约定、代码位置、项目偏好、长期约束   | 长期保留，变更时更新 | `workspaceRoot`            |
| `user`    | 跨项目用户      | 用户偏好、工作方式、长期个人设置         | 用户删除或更正前保留 | 无，必要时需用户确认       |

说明：

- `knowledge` 不作为 `MemoryKinds`。稳定文档、业务知识、技术资料应进入 Knowledge 域，Memory 只保存 agent/用户上下文、决策和可复用运行经验。
- 组织级共享知识目前可先进入 Knowledge 域；未来如需要 org memory，可单独扩展，而不是复活 `knowledge` kind。

## 记忆分类

每条记忆必须在 `metadata.memoryCategory` 标明长期记忆类型：

- `semantic`：稳定事实、偏好、概念关系、项目事实。
- `episodic`：某次任务/会话的可复用经验、完成记录、失败原因。
- `procedural`：操作流程、规则、偏好的工作方式、检查清单。

每条记忆还应在 `metadata.memorySubtype` 标明业务子类：

- `preference`：用户或项目偏好。
- `stable_fact`：稳定事实。
- `project_decision`：项目决策。
- `task_state`：任务状态。
- `procedure`：步骤或流程。
- `correction`：用户纠错或事实更正。
- `entity_profile`：人、项目、产品、组织等实体画像。
- `qa_summary`：从问答生成的可复用摘要。
- `coding_session`：编码会话沉淀。

## 生成输出模板

模型生成记忆草稿时必须输出严格 JSON：

```json
{
  "shouldRemember": true,
  "skipReason": "",
  "kind": "project",
  "memoryCategory": "semantic",
  "memorySubtype": "project_decision",
  "title": "项目 API 错误码约定",
  "summary": "该项目对外 API 使用统一 JSON 错误码结构。",
  "content": "- 结论：对外 HTTP API 返回统一 JSON 错误结构。\n- 使用场景：新增或调整接口时沿用该结构。\n- 边界：内部脚本输出不受此约束。\n- 失效条件：项目 API 规范文档更新并声明替代规则。",
  "tags": ["api", "error-handling", "project-rule"],
  "confidence": 0.91,
  "sensitivity": "internal",
  "metadataPatch": {
    "workspaceRoot": "/repo/app",
    "taskKey": "api-contract",
    "entityRefs": ["api", "error-code"],
    "evidence": [
      {
        "type": "chat-message",
        "sessionId": "session-1",
        "messageIds": ["user-1", "assistant-1"]
      }
    ],
    "expiresAt": null,
    "reviewAfter": 1798752000000,
    "mergeKey": "project:/repo/app:api-error-code-contract"
  }
}
```

写入 `MemoryUpsertInput` 时映射为：

```json
{
  "kind": "project",
  "title": "项目 API 错误码约定",
  "summary": "该项目对外 API 使用统一 JSON 错误码结构。",
  "content": "- 结论：...\n- 使用场景：...\n- 边界：...\n- 失效条件：...",
  "source": "chat-qa-summary",
  "tags": ["api", "error-handling", "project-rule"],
  "metadata": {
    "memoryTemplateVersion": 1,
    "memoryCategory": "semantic",
    "memorySubtype": "project_decision",
    "confidence": 0.91,
    "sensitivity": "internal",
    "workspaceRoot": "/repo/app",
    "taskKey": "api-contract",
    "entityRefs": ["api", "error-code"],
    "evidence": [
      {
        "type": "chat-message",
        "sessionId": "session-1",
        "messageIds": ["user-1", "assistant-1"]
      }
    ],
    "expiresAt": null,
    "reviewAfter": 1798752000000,
    "mergeKey": "project:/repo/app:api-error-code-contract",
    "curationVersion": 1
  }
}
```

## 字段规范

| 字段                        | 规范                                                               |
| --------------------------- | ------------------------------------------------------------------ |
| `shouldRemember`            | 只有稳定、可复用、未来会影响回答或执行的信息才为 `true`。          |
| `skipReason`                | `shouldRemember=false` 时必填，一句话说明跳过原因。                |
| `kind`                      | 只能是 `session`、`task`、`project`、`user`。                      |
| `memoryCategory`            | 必须是 `semantic`、`episodic`、`procedural`。                      |
| `memorySubtype`             | 必须使用本规范定义的子类。                                         |
| `title`                     | 单一主题，不超过 96 字符；避免“问答摘要 1”这类弱标题。             |
| `summary`                   | 一句话，不超过 220 字符；用于列表和召回上下文。                    |
| `content`                   | 结构化短内容，不超过 1900 字符；优先写结论、场景、边界、失效条件。 |
| `tags`                      | 2-8 个短标签，小写短横线或简短中文，不能写空泛标签。               |
| `confidence`                | 0-1；表达模型对该记忆稳定性、可复用性、来源明确性的综合判断。      |
| `sensitivity`               | `public`、`internal`、`personal`、`secret_candidate`。             |
| `metadataPatch.evidence`    | 至少记录可追溯来源；不要保存大段原文。                             |
| `metadataPatch.mergeKey`    | 推荐生成稳定合并键，降低重复记忆堆积。                             |
| `metadataPatch.expiresAt`   | 明确临时性内容必须给过期时间；长期内容为 `null`。                  |
| `metadataPatch.reviewAfter` | 对项目规则、任务状态、用户偏好建议设置复核时间。                   |

## 写入门槛

自动写入：

- `confidence >= 0.85`
- 非敏感，或已脱敏。
- 有明确来源和边界。
- 与现有记忆无冲突，或可安全合并。

候选待审：

- `0.65 <= confidence < 0.85`
- 涉及用户长期偏好但没有明确确认。
- 涉及项目规则但证据来自一次性推断。
- 与已有记忆存在轻微冲突。

跳过：

- `confidence < 0.65`
- 寒暄、一次性状态、临时排查过程。
- 大段原文、日志、工具输出、链式思考。
- 密钥、token、密码、未脱敏 PII。
- 无法确定作用域或无法追溯来源。

## 内容格式

`content` 推荐使用固定短结构：

```text
- 结论：...
- 使用场景：...
- 边界：...
- 失效条件：...
```

不同子类可微调：

- `preference`：偏好、适用范围、例外。
- `project_decision`：决策、理由、影响范围、失效条件。
- `procedure`：触发条件、步骤、校验方式。
- `task_state`：当前状态、已完成、待处理、相关路径。
- `correction`：旧说法、新事实、生效范围。
- `coding_session`：任务、变更路径、验证结果、后续建议。

## 合并与冲突规则

- 同 `kind + workspaceRoot + taskKey + mergeKey` 优先合并，不新增。
- 用户显式纠错优先级最高，应覆盖旧事实，并在 metadata 记录 `supersedesMemoryIds`。
- 新记忆与旧记忆只补充不冲突时，追加到旧内容的“补充更新”段落。
- 冲突但无法判断真伪时，保存为候选，不自动覆盖。
- `session` 可沉淀到 `task` / `project`，但必须经过确认或高置信规则。

## 生命周期

| 类型      | 默认策略                                                   |
| --------- | ---------------------------------------------------------- |
| `session` | 可沿用当前 45 天自动归档策略。                             |
| `task`    | 任务完成后 7-30 天复核；可提升到 project 或归档。          |
| `project` | 长期保留；项目结构或规范变化时更新/废弃。                  |
| `user`    | 长期保留；用户可查看、编辑、删除；涉及个人信息时应更谨慎。 |

推荐 metadata：

```json
{
  "lifecycle": {
    "state": "active",
    "expiresAt": null,
    "reviewAfter": 1798752000000,
    "supersedesMemoryIds": [],
    "supersededByMemoryId": null
  }
}
```

为兼容现有过滤，`expiresAt`、`reviewAfter` 可同时保留在 metadata 顶层。

## 安全与隐私

- 默认不保存密钥、token、密码、cookie、私钥、完整身份证号、银行卡号等。
- 个人偏好可以保存，但要避免过度心理画像和无来源推断。
- 用户说“不要记住”“临时”“这次不要作为偏好”时必须跳过。
- 对 `personal` 或 `secret_candidate` 记忆，不应自动提升为长期 user/project 记忆。
- UI 应展示来源、更新时间、类型、作用域、删除/归档入口。

## 召回注入

- 不把所有记忆灌入 prompt，只召回与当前任务相关的少量记忆。
- 排序建议：明确 scope 匹配 > 高置信 > 最近更新 > 用户/项目稳定偏好 > session/task 临时状态。
- 长期记忆进入系统/开发者上下文前应压缩为摘要，保留 id 和来源，便于解释与删除。
- 最近 4-6 条对话仍作为短期上下文保留，避免长期索引延迟导致漏召回。

## 推荐落地步骤

1. 新增 `MemoryTemplateMeta` 类型与 parser，放在 `packages/core/src/memory/`。
2. 给 `MemoryCurationService` 和 QA 生成提示词加入本规范 JSON 字段。
3. `parseCuratedDrafts` 归一化 `memoryCategory`、`memorySubtype`、`confidence`、`sensitivity`、`evidence`。
4. 低置信或敏感内容进入候选状态，不直接写正式记忆。
5. Memory UI 显示分类、置信度、来源、作用域、生命周期。
6. 增加测试：跳过规则、敏感脱敏、schema 兼容、合并键、冲突候选、user 记忆确认。

## 参考资料

- OpenAI Help Center: Memory FAQ, https://help.openai.com/en/articles/8590148-memory-faq
- Claude Docs: Memory tool, https://docs.claude.com/en/docs/agents-and-tools/tool-use/memory-tool
- LangChain Docs: Memory overview, https://docs.langchain.com/oss/python/concepts/memory
- LlamaIndex Docs: Agent memory, https://developers.llamaindex.ai/python/framework/module_guides/deploying/agents/memory/
- Mem0 Docs: Memory types, https://docs.mem0.ai/core-concepts/memory-types
- Zep Docs: Memory API, https://help.getzep.com/v2/memory
