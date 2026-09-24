# Agent 开发约束

## 类型检查资源边界

- 类型检查只运行 `bun run typecheck`（四个分区顺序执行，全量约 5 秒）；只看一侧时用 `typecheck:node` / `typecheck:web`。
- 禁止直接对 `tsconfig.node.json`、`tsconfig.web.json` 或整个源码树启动单个 TypeScript Program。
- 类型检查必须保持顺序执行，并保留单分区 2GB 内存、45 秒超时和低 CPU 优先级限制。
- 某个分区超过预算时继续拆分分区，不得提高内存或超时绕过限制。
