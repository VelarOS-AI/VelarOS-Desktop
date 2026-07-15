# Tests

项目测试只使用两个根目录：

- `maintained/`：长期维护的回归测试，跟随 Git 提交并可被包脚本或 CI 调用。内部保留原来的 `packages` / `scripts` / `src` 层级，便于找回所属模块。
- `temporary/`：一次性调试、实验或复现文件，默认被 Git 忽略，不进入构建和 CI。

新增长期测试时，请放在 `tests/maintained/<原所属路径>/`；不要在 `src`、`scripts` 或 `packages` 下重新创建分散的 `test` 目录或 `*.test.*` / `*.spec.*` 文件。

常用运行方式：

```bash
# 主进程 TypeScript 测试（预加载 VelarOS globals）
bun test --preload ./tests/maintained/setup.ts tests/maintained/src

# 某个 package 的构建与长期测试
bun run --cwd packages/workspace test

# 发布与打包脚本回归测试
node --test tests/maintained/scripts/**/*.test.mjs tests/maintained/testLocationPolicy.test.mjs
```
