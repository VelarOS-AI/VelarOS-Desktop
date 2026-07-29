# Memory 产品接入

Memory 与 Knowledge 已从 Desktop 硬切到独立私有仓 `VelarOS-AI/VelarOS-Memory`：

- `@velaros-ai/memory`：长期记忆树、治理、查询与迁移运行时。
- `@velaros-ai/knowledge`：工作区知识摄取、文本/向量检索与知识工具。
- `@velaros-ai/memory-adapter-kernel`：Memory 与 Kernel 三端口接线。

产品规范、评审记录、测试和发布契约均以 `VelarOS-AI/VelarOS-Memory` 为唯一事实来源：

- [记忆树产品需求](https://github.com/VelarOS-AI/VelarOS-Memory/blob/main/docs/memory-tree-product-requirements.md)
- [记忆树产品架构](https://github.com/VelarOS-AI/VelarOS-Memory/blob/main/docs/memory-tree-product-architecture.md)
- [记忆树 v2 冻结规范](https://github.com/VelarOS-AI/VelarOS-Memory/blob/main/docs/memory-tree-spec-freeze.md)
- [Memory 仓说明](https://github.com/VelarOS-AI/VelarOS-Memory/blob/main/README.md)

## 后端 mod 化定位（2026-07-29 判决，指针）

记忆**后端形态**已由 [kernel-contract.md §15.7](./kernel-contract.md#157-记忆后端-mod-化2026-07-29)
与 [mod-architecture-blueprint.md §九](./mod-architecture-blueprint.md#九记忆后端-mod2026-07-29-判决)
统一裁决，本仓与独立仓的规范正文**不因此重写**：

- **后端三档**：`memory-files`（bundled 默认恒装，权威层）/ `memory-vector`（市场可选，派生索引）/
  `memory-tree`（**未来后端档**）。上面四份独立仓规范描述的是 **memory-tree 这一档**的产品内容。
- **memory-tree 的产品判决不变**：五物理根、Evidence 溯源、Dream、TreeDiff、可证明擦除（密钥体系
  不可后补）原样成立；改判的只有**宿主形态**——它从「记忆库本体」变成经 capability token 注册的
  **一个后端 mod**，不再是默认恒在的地基。
- **向量层降位**：记忆域向量索引 = 可选派生索引（住 `memory-vector`），卸载只删索引、权威内容零丢失；
  `@velaros-ai/knowledge` 的工作区知识向量层**不在本判决范围**。
- **迁移接缝**：本仓的宿主 façade 与三端口接线不因判决改动；实施批次（P0' 契约 → files → vector →
  迁移）见蓝图 §9.7。

Desktop 只保留宿主 façade、数据库/路径/HTTP/provider 注入以及
`mountMemoryAdapter` 组合接线。Desktop 不再拥有 Memory/Knowledge 产品实现、DDL
常量、CLI、产品探针或规范正文。

`bun run check` 只验证 Desktop 本仓和已安装的正式包，不要求相邻目录存在
VelarOS-Memory checkout。需要做跨仓集成回归时，显式运行：

```bash
VELAROS_MEMORY_REPOSITORY=/absolute/path/to/VelarOS-Memory \
  bun run scripts:run check:integration:memory
```

该命令调用 Memory 仓自己的完整 `check`，不复制其产品探针，也不进入 Desktop
安装、开发、构建或默认检查链。

权威切换与旧表删除仍受双闸门约束：只有在同一报告摘要上完成精确 parity、真机回执，
并得到用户明确签字后，才允许切换 authority pointer；旧库在此之前始终只读保留。
