# Tests

项目测试只使用两个根目录：

- `maintained/`：长期维护的回归测试，跟随 Git 提交并可被包脚本或 CI 调用。内部保留原来的 `packages` / `scripts` / `src` 层级，便于找回所属模块。
- `temporary/`：一次性调试、实验或复现文件，默认被 Git 忽略，不进入构建和 CI。

新增长期测试时，请放在 `tests/maintained/<原所属路径>/`；不要在 `src`、`scripts` 或 `packages` 下重新创建分散的 `test` 目录或 `*.test.*` / `*.spec.*` 文件。

常用运行方式：

```bash
# 全部长期回归：逐文件隔离，并按测试契约自动选择 Node 或 Bun
bun run test

# 某个 package 的构建与长期测试
bun run --cwd packages/project test

# 单个 TypeScript / Bun 测试
bun test tests/maintained/src/path/to/example.test.ts --preload ./tests/maintained/setup.ts

# 单个纯 Node 脚本测试
node --test tests/maintained/scripts/path/to/example.test.mjs
```

不要按扩展名批量选择运行器：少数 `.mjs` 使用 `bun:test` 或直接导入 TypeScript，必须由 Bun
执行；renderer 边界和大多数脚本测试则必须由 Node 执行。根级 `test` 命令是这条契约的唯一批量入口。
