# Memory 产品接入

长期记忆的实现在 Platform：`@velaros-ai/velaros/memory`（`../VelarOS-Platform/packages/velaros/memory`），
设计与取舍见 Platform 的 `docs/decisions/0010-memory-slimming.md`（ADR 0010）。记忆是一个作用域一个目录的
Markdown，一条记忆一个文件；没有向量层，也没有知识库。

## Desktop 怎么接

- **记忆库**：主进程 `MemoryService`（`src/main/platform/application/services/MemoryService.ts`）持有，
  根目录是数据根下的 `long-term-memory/`。旧版的 `memory/`（记忆树与文件档）原样留在盘上，不迁移、不再读取。
- **作用域**：项目会话按工作区的真实路径各一份（`project:<路径>`），系统会话共用 `system`，
  浏览器与外部引擎的会话不接记忆。
- **每一轮**：`ConversationRuntime` 打开会话前向 `MemoryService` 要这一轮的作用域，交给 Platform 运行时，
  模型经 `velaros:system` 的 `memory.recall/save/remove` 读写。这一轮开始时排好的索引（`renderIndex()`）
  附在宿主指令最后，本轮内不变。
- **开关**：设置里的 `memory.enabled` 关掉后一轮都不接，已存的记忆留着。
- **设置页**：「记忆」页签列出有记忆的作用域和条目，能看正文、确认后删除；不提供新建与编辑，
  要改内容直接改作用域目录里的 Markdown。通道 `Memory_ListScopes`、`Memory_ListEntries`、
  `Memory_RemoveEntry`，都在高危名单里。

## 不再有的

记忆树、证据采集与后台整理、按会话排除与会话级「自动记忆」开关、向量索引与 LanceDB 插件、
嵌入模型设置，都随 ADR 0010 删除。
