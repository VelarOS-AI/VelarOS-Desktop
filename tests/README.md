# Tests

长期回归测试只放在 `tests/` 下，内部按被测代码的路径镜像：`tests/src/...` 对应 `src/...`，`tests/scripts/...` 对应 `scripts/...`，`tests/packages/<包>/` 测本仓那个包的源码。不要在 `src`、`scripts` 或 `packages` 下放 `*.test.*` / `*.spec.*` 文件（`testLocationPolicy.test.mjs` 会拦）。

例外：`tests/scripts/conversation/` 是主进程对话链路的集成测试（真实打包 Platform 运行时、起子进程），要用 Node 运行器跑，而 `tests/src/` 下的一律交给 Bun，所以它们不放进 `tests/src/main`。`check:conversation-runtime` 直接跑其中的 `runtime.test.mjs`。

```bash
# 全部回归：逐文件隔离运行，按测试契约自动选择 Node 或 Bun
bun run test

# 单个 TypeScript / Bun 测试
bun test ./tests/src/path/to/example.test.ts

# 单个纯 Node 脚本测试
node --test tests/scripts/path/to/example.test.mjs
```

不要按扩展名批量选择运行器：少数 `.mjs` 使用 `bun:test` 或直接导入 TypeScript，必须由 Bun 执行；renderer 边界和大多数脚本测试则必须由 Node 执行。根级 `test` 命令是这条契约的唯一批量入口。
