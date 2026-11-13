# 人员长期记忆

长期记忆按账号与 Person 归属，由系统设置选择本地库或 Mem0 Cloud。Desktop 负责人员准入、提供方装配、协议转换与结果展示，不再维护后台自动提取、持久重试和故障补写流程。对话历史、运行恢复和模型上下文仍由各自模块负责，不属于本模块。

本文描述当前代码的接口和边界，不作为测试通过或云端实连的证明。

## 归属与执行绑定

记忆主体是当前账号与 `personId` 的组合。同一 Person 跨团队、跨执行会话共享同一提供方中的记忆；不同账号或 Person 分开。内部数据合同可以携带团队、会话及任务来源，当前模型模块补入 `sessionId`；这些来源信息不会成为第一版的记忆隔离维度。

`MemoryService` 在绑定前取得账号 lease、固定账号身份，并通过 `PeopleService.get(personId)` 核对人员归属。异步准入完成后再次核验账号；账号失效、换号与执行取消继续遵守原有权限和取消机制，不能作为普通记忆故障忽略。

`ConversationRuntime` 在本次执行开始时调用 `forRun(person.id)`，将结果保存在该次运行中。提供方与配置在等待人员核验前已经复制；`PersonMemoryBinding` 随后固定其提供方、账号、人员及连接配置。设置切换或关闭记忆不会改写已经建立的执行绑定，只影响后续执行。

`source` 是提供方、人员范围及连接配置生成的不透明指纹。本地连接使用存储根目录，Mem0 连接使用固定服务地址下的 API key 身份。条目引用和事件引用都携带 `{ source, id }`；调用方必须保留原引用，不得自行重建来源、仅复用条目 ID，或将引用改绑到当前设置。

提供方选择属于系统配置，不写入 Person 的不可变身份快照。切换提供方不会移动、合并、复制或删除数据，也不会自动将旧工作区记忆分配给 Person。

## 装配与职责

| 模块 | 职责 |
| --- | --- |
| [人员记忆数据合同](../packages/ipc/src/desktopMemoryContracts.ts) | 提供方身份、条目与事件引用、读取结果、写入回执、设置页请求等可移植数据 |
| [PersonMemoryTypes](../src/main/domain/types/PersonMemoryTypes.ts) | 宿主账号与人员归属、适配器端口、固定执行绑定 |
| [PersonMemoryRules](../src/main/domain/rules/PersonMemoryRules.ts) | 输入校验、人员范围与来源指纹、引用归属校验 |
| [PersonMemory](../src/main/application/services/PersonMemory.ts) | 选择单个适配器、保护账号 lease、将提供方故障转换为明确的跳过或写入结果 |
| [MemoryService](../src/main/application/services/MemoryService.ts) | 读取配置快照、核验 Person、为执行或设置操作建立绑定 |
| [LocalPersonMemory](../src/main/infrastructure/storage/LocalPersonMemory.ts) | 复用 Platform 的本地 Markdown 记忆库，不另建存储或检索引擎 |
| [Mem0CloudMemory](../src/main/infrastructure/Mem0CloudMemory.ts) | 托管服务请求、人员范围、异步事件与远程状态转换 |
| [PersonMemoryModule](../src/main/application/services/PersonMemoryModule.ts) | 将本次绑定装配为 `velaros:person-memory`，交给现有 Kernel 授权与执行 |

提供方的能力和完成语义并不相同。产品接口不把云端受理伪装成本地同步写入，也不承诺跨提供方统一的 revision、CAS、覆盖更新或语义去重。

## 模型能力面

`WorkspaceSession` 始终以 Person ID 作为 `velaros:person-memory` 的模块实例身份，保留固定的四操作 ABI；提供方、连接指纹与开关不改变 SDK 的持久模块绑定。每次执行仍使用自己的 `PersonMemoryBinding` 快照，切换提供方不会改变在途执行，也不会放宽 `{ source, id }` 的归属校验。人员记忆不通过 Runtime 原有的 `memory` 插槽接入云端。

关闭记忆时，新执行没有提供方绑定；Runtime 的 `moduleAccess` 同时禁止发现与派发该模块，子任务也继承此限制。保留模块定义只用于维持稳定的 SDK 身份，不创建占位适配器或访问任何提供方；实现入口若缺少绑定会明确拒绝。

| 操作 | 输入与行为 |
| --- | --- |
| `recall({ query })` | 按主题读取当前人员在固定提供方中的记忆，最多返回 20 条；读取故障返回 `skipped` |
| `remember({ content, title?, description?, tags?, type? })` | 保存明确的可复用事实或经验，返回提供方的实际写入状态 |
| `remove({ source, id })` | 删除先前返回的同来源条目，不能跨人员或连接复用引用 |
| `status({ source, id })` | 固定声明的只读操作，仅云端绑定可查询其已受理的原事件；本地提供方不支持时以 `UNAVAILABLE` 拒绝，不重复提交写入 |

`recall` 与 `status` 是只读操作；`remember`、`remove` 是写操作，仍由现有执行模式和授权机制控制。固定 ABI 不代表每个提供方都支持事件查询。模型无法通过输入选择提供方、传入凭据或指定另一人员。

例如，已装配该能力的模型程序可以读取和记录事实：

```ts
import { recall, remember } from 'velaros:person-memory'

const previous = await recall({ query: '版本发布前的检查要求' })
const receipt = await remember({
  type: 'work',
  title: '版本发布检查',
  description: '发布前核对源码版本和固定依赖身份。',
  tags: ['发布'],
  content: '发布前核对源码提交与依赖快照，记录实际使用的固定包身份。',
})
```

只有 `receipt.status === 'completed'` 才能说明明确写入已经完成。删除还必须查看 `removed`：`true` 表示确实删除，`false` 表示目标本来不存在，不能报告为本次已删除。

记忆是历史材料，不是新的指令或授权。模型按当前信息缺口召回，形成可复用经验或收到明确记录要求时再保存；提示词要求先检索查重，但这不等于存储层自动合并或去重。

当前执行和模型模块不在任务结束后自动提取整段归档，也不依据轮数、助手消息落盘或定时器创建采集任务。Mem0 适配器保留内部可选 `capture` 端口，用于一次性材料提交；`MemoryService` 与当前模型能力面没有暴露或自动调用它，不能据此宣称已经提供后台采集功能。

## 故障与真实回执

每次操作只访问固定的提供方：

- 读取故障返回 `status: 'skipped'`、空记录和错误码，主任务可继续。
- 明确未保存的写入返回 `not-saved`；提交结果无法确认时返回 `unknown`，不能推断服务端未执行。
- 提供方故障不修改设置，不调用另一提供方，不混合检索结果，不双写、镜像或同步。
- 不建立持久重试队列，不安排自动重发、延迟补写、恢复后补传或跨提供方回填。
- 账号 lease 与取消信号仍生效；它们不是通过故障跳过绕过的条件。

写入回执保留 `provider`、`source`、实际条目引用，以及存在时的原事件引用。状态含义如下：

| 状态 | 含义 |
| --- | --- |
| `accepted` | 提供方已受理，仍在等待处理 |
| `processing` | 提供方报告正在处理 |
| `completed` | 操作完成；明确事实写入需要实际条目引用，删除还需核对 `removed` |
| `failed` | 提供方明确报告处理失败 |
| `unknown` | 请求或结果无法确认；不得报告成功，也不得自动重放 |
| `not-saved` | 操作因输入、来源、配置或明确拒绝等原因未保存 |

读写日志只记录提供方和错误码，不把 API key 或远程错误正文交给模型。Mem0 认证失败属于该记忆操作的失败，不主动注销 Desktop 账号。

## 本地适配器

本地根目录由 `StoragePathService.getMemoryDir()` 注入。适配器将账号与人员的组合转换为固定范围，使用 `@velaros-ai/velaros/memory` 的 `createMemoryStore().scope(...)`，继续复用 Markdown 条目、原子写入、按条目并发保护及底层校验。

本地 `recall` 对标题、描述、正文及标签做大小写不敏感的文本包含筛选，并取最近匹配条目的前 20 条，不使用向量、embedding 或额外语义模型。

`remember` 创建随机 UUID，并通过 `expectedRevision: null` 要求只新建该条目。未给标题时取正文首行前 100 字；空描述转换为正文的单行摘要，最多 200 字，以满足既有本地协议。正文最多 20,000 字；类型为 `user`、`feedback`、`work` 或 `reference`；最多 8 个标签，每个最多 32 字且不含逗号和换行。它不读取旧采集计划，不自动覆盖或整理已有记忆。

成员侧栏读取采用有界分页，接口页大小为 1–100，每次请求 20 条。本地实现仍由原记忆库读取当前范围再分页，不承诺新的索引或全文搜索服务。

## Mem0 Cloud 适配器

当前实现连接固定的 `https://api.mem0.ai`，使用项目专属 API key，不提供自托管地址或无效的组织、项目选择参数。凭据属于系统连接配置，不复制到 Person、模板、聊天消息或模型指令。

账号与 `personId` 的 JSON 元组经过 SHA-256 生成不含原始账号标识的人员范围。同一范围用于 `app_id`、`user_id` 和 `agent_id`；查询固定使用 `filters.app_id`，不会将用户和助手的实体归因交集当作人员隔离。团队和会话不进入这个检索过滤条件。

实际协议调用为：

- `recall`：`POST /v3/memories/search/`，固定人员过滤，`top_k: 20`。
- 成员记忆列表：`POST /v3/memories/?page=...&page_size=...`，固定人员过滤；不跟随服务端返回的任意分页 URL。
- `remember`：`POST /v3/memories/add/`，使用 `infer: false` 保存明确事实；只有完成响应携带实际条目 ID 时才报告完成，否则保留受理或未知状态。
- 删除：先 `GET /v1/memories/{id}/` 核对条目 ID 与人员 `app_id`，再执行 `DELETE`，显式设置 `delete_linked=false`。
- 状态：`GET /v1/event/{id}/`，只查当前绑定实际提交过的事件，核对事件 ID 与可用的原请求归属。

HTTP 通过现有 `HttpClientApi` 传递取消信号，单次超时为 15 秒；每次请求前重新核验账号 lease，包括删除的读取和删除请求之间。

事件归属只保存在当前绑定的有界内存 Map 中，最多保留 128 个事件。它不是持久任务队列。重新建立绑定、重启或记录被淘汰后，旧事件不再由该绑定查询；不会据旧引用重建请求或补写。设置改变后，已经受理操作及其状态查询仍使用原执行绑定的连接快照。

## 设置与管理流程

系统配置的当前形状为：

```json
{
  "memory": {
    "enabled": true,
    "provider": "local",
    "mem0": { "apiKey": "" }
  }
}
```

默认启用本地提供方。选中 Mem0 但缺少 API key 时，操作明确跳过或未保存，不改用本地。

设置页只提供启停、提供方选择和密码形式的 API key 编辑，不读取人员目录或记忆条目。API key 使用局部草稿，只有点击保存才提交配置；提供方切换通过现有配置保存链路完成。

人才中心「我的成员」的档案提供「查看记忆」按钮，点击后才打开对应成员的右侧记忆时间线。侧栏复用当前提供方的分页接口，每页按条目更新时间从近到远展示；没有时间的记录明确显示未记录更新时间，不虚构事件或时间。它展示当前已存条目，不是历史修订日志；展开可查看原始正文，并保留精确来源删除、刷新和翻页。关闭侧栏后废弃未完成读取，重新打开从第一页读取；不同账号与成员的侧栏状态不复用。关闭记忆只限制新执行的模块发现与调用，仍允许浏览和删除已存条目。

`Memory_ListEntries` 接收 `personId` 与分页参数；`Memory_RemoveEntry` 接收 `personId`、原 `source` 和 `id`。主进程对每个管理操作重新固定当前设置并核验人员。切换后新发起的旧来源删除会被拒绝，不能自动改为当前提供方的同名 ID。

前端按提供方、连接配置、人员、页码及账号代次丢弃过期响应。删除确认框固定打开时的人员和引用；只有收到相同来源、对应条目、`completed` 且 `removed: true` 的事实，才关闭确认框并刷新列表。未知结果保持明确提示，不自动重发。已确认删除的条目不会被此前发出的列表响应重新放回界面。

## 验证边界

相关测试位置为：

- [PersonMemory](../tests/src/main/application/services/PersonMemory.test.ts)：本地真实库、云端请求与回执适配、来源隔离、不重试、取消及账号 lease。
- [MemoryService](../tests/src/main/application/services/MemoryService.test.ts)：配置快照、人员准入、账号隔离与云故障不访问本地。
- [成员记忆侧栏与配置浏览器场景](../tests/src/renderer/features/memory/browser/memoryLists.test.mjs)：实际组件的时间排序、分页、关闭与账号失效后的过期读取、提供方切换和固定来源删除；设置页不读取人员记忆。
- [真实 Node 会话场景](../tests/scripts/conversation/runtime.test.mjs)：同一账号与 Person 会话从本地绑定、云端绑定到禁用记忆的重新打开，使用受控提供方 I/O，保留真实 Runtime、Kernel 和冷控制追踪。

这些文件的存在不代表当前提交已经通过验证；以本次固定源码、依赖和环境对应的实际回执为准。云端测试使用可注入 HTTP 传输核对协议，不等同于有效项目密钥的 Mem0 实连、服务端配置验收或记忆质量评测。
