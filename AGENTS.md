# Agent 开发约束

先读 [docs/architecture.md](docs/architecture.md)（布局与主线）、[docs/development.md](docs/development.md)（命令、测试、门禁、验证）和 [docs/code-standard.md](docs/code-standard.md)（代码规范）。

## 基本约定

- 包管理只用 Bun。Platform（`../VelarOS-Platform`）与 UI（`../VelarOS-UI/packages/ui`）是本机链接的兄弟仓：只经包入口导入；需要 Platform 或 UI 加 hook、改接口、修 bug 时先和维护者确认，Desktop 侧先绕开推进。
- 测试只放 `tests/`，路径镜像被测代码；单个文件用 `bun test ./tests/src/<path> --preload ./tests/setup.ts` 或 `node --test tests/scripts/<path>`，批量只用 `bun run test`。
- 提交前跑 `bun run check`，逐项核对暂存集，只暂存本次改动；不要用 `git stash`。
- 验证真实运行走 `bun run scripts:run dev:smoke`、CDP 或 velar-hooks（见 [docs/headless-driving.md](docs/headless-driving.md)），不要接管用户屏幕。

## 类型检查资源边界

- 类型检查只运行 `bun run typecheck`（四个分区顺序执行，全量约 5 秒）；只看一侧时用 `bun run scripts:run typecheck:node` / `typecheck:web`。
- 禁止直接对 `tsconfig.node.json`、`tsconfig.web.json` 或整个源码树启动单个 TypeScript Program。
- 类型检查必须保持顺序执行，并保留单分区 2GB 内存、45 秒超时和低 CPU 优先级限制。
- 某个分区超过预算时继续拆分分区，不得提高内存或超时绕过限制。
