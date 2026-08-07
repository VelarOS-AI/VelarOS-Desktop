# Memory 产品接入

Memory 与 Knowledge 不在 Desktop 内实现，位于
`../VelarOS-Platform/packages/memory`。对外以单包 subpath 分区：

- `@velaros-ai/memory`：长期记忆树、治理、查询与迁移运行时（`packages/memory/src`）。
- `@velaros-ai/memory/knowledge`：工作区知识摄取、文本/向量检索与知识工具（`src/knowledge`）。
- `@velaros-ai/memory/adapter-kernel`：Memory 与 Kernel 三端口接线（`src/adapter-kernel`）。
- `@velaros-ai/memory/files` / `./vector` / `./backend`：后端三档的落点（见下）。

产品规范、评审记录与发布契约的唯一事实来源是 **Platform 仓的 `docs/memory/`**：

- [记忆树产品需求](https://github.com/VelarOS-AI/VelarOS-Platform/blob/main/docs/memory/memory-tree-product-requirements.md)
- [记忆树产品架构](https://github.com/VelarOS-AI/VelarOS-Platform/blob/main/docs/memory/memory-tree-product-architecture.md)
- [记忆树 v2 冻结规范](https://github.com/VelarOS-AI/VelarOS-Platform/blob/main/docs/memory/memory-tree-spec-freeze.md)
- [记忆树修订说明](https://github.com/VelarOS-AI/VelarOS-Platform/blob/main/docs/memory/memory-tree-revision-notes.md)

> 本地 checkout 时对应 `../VelarOS-Platform/docs/memory/*.md`。这些是**冻结规范**，
> 不随宿主形态判决重写。

## 后端 mod 化定位（2026-07-29 判决，指针）

记忆**后端形态**已由 [kernel-contract.md §15.7](./kernel-contract.md#157-记忆后端-mod-化2026-07-29)
与 [mod-architecture-blueprint.md §九](./mod-architecture-blueprint.md#九记忆后端-mod2026-07-29-判决)
统一裁决，规范正文**不因此重写**：

- **后端三档**：`memory-files`（bundled 默认恒装，权威层）/ `memory-vector`（市场可选，派生索引）/
  `memory-tree`（**未来后端档**）。上面几份冻结规范描述的是 **memory-tree 这一档**的产品内容。
- **memory-tree 的产品判决不变**：五物理根、Evidence 溯源、Dream、TreeDiff、可证明擦除（密钥体系
  不可后补）原样成立；改判的只有**宿主形态**——它从「记忆库本体」变成经 capability token 注册的
  **一个后端 mod**，不再是默认恒在的地基。
- **向量层降位**：记忆域向量索引 = 可选派生索引（住 `memory-vector`），卸载只删索引、权威内容零丢失；
  `@velaros-ai/memory/knowledge` 的工作区知识向量层**不在本判决范围**。
- **项目记忆随 git**：项目根 `.velaros/memory/` = 团队共享记忆，全局记忆仍住 userData（§15.7 裁决六）。
- **迁移接缝**：本仓的宿主 façade 与三端口接线不因判决改动；实施批次（P0' 契约 → files → vector →
  迁移）见蓝图 §9.7。

## 动词表收敛 4+2（2026-08-05 判决）

窄端口动词面 = **权威层四必备 `capture / recall / inspect / archive`** + **能力扩展
`dream / govern`**。判决全文与理由在
[kernel-contract.md §8](./kernel-contract.md#8-记忆库独立产品)，这里只记产品面的三条后果：

- **`erase` 改名 `archive`**：两个后端实现做的都是归档（退出普通召回、内容一个字节不删）。
  工具契约、IPC、设置页一律讲「归档」，不再出现让人以为能删的措辞。
- **`dream` / `govern` 降为能力扩展**：设置页的「现在整理」只在后端声明 `dream` 时出现；
  聊天页顶栏右上角「⋯」菜单里的「不要记住这段对话」只在后端声明 `govern` 时出现
  （默认文件后端两者皆无，入口隐藏）。
- **设置页不再把动词原样打给用户**：改成能力化文案（支持召回 / 支持归档 / 支持后台整理 /
  支持按会话排除）。

### 真擦除（purge）需求：转记忆树档待落地

「可证明擦除」（crypto-shred，`ContentKeyService`）是**记忆树档的产品级需求，不是窄端口动词**。
现状：两个已接线后端都只能归档，产品面**没有任何路径能物理删除一条记忆**。落地要求：

1. 与工具入口（`memory:purge` 或同义动词）、UI 入口、二次确认**同批交付**——没有入口就不写进
   任何动词表；
2. 归档与擦除是两个概念，不许再挤进一个名字（原则 10）；
3. 落地前，任何文案都不得暗示记忆可以被删除。

## Desktop 侧只有什么

Desktop 只保留宿主 façade、数据库/路径/HTTP/provider 注入以及 `mountMemoryAdapter` 组合接线。
Desktop **不拥有** Memory/Knowledge 产品实现、DDL 常量、CLI、产品探针或规范正文
（门：`velaros/memory-product-boundary`）。

`bun run check` 只验证 Desktop 本仓和已安装的正式包，不要求相邻目录存在 Platform checkout。
需要做跨仓集成回归时，显式运行：

```bash
VELAROS_MEMORY_REPOSITORY=/absolute/path/to/VelarOS-Platform \
  bun run scripts:run check:integration:memory
```

该命令调用 Platform 记忆域自己的完整门禁，不复制其产品探针，也不进入 Desktop 安装、开发、
构建或默认检查链。

权威切换与旧表删除仍受双闸门约束：只有在同一报告摘要上完成精确 parity、真机回执，
并得到用户明确签字后，才允许切换 authority pointer；旧库在此之前始终只读保留。
