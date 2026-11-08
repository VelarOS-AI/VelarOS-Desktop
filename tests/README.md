# Tests

长期回归测试只放在 `tests/` 下，内部按被测代码的路径镜像：`tests/src/...` 对应 `src/...`，`tests/scripts/...` 对应 `scripts/...`，`tests/packages/<包>/` 测本仓那个包的源码。不要在 `src`、`scripts` 或 `packages` 下放 `*.test.*` / `*.spec.*` 文件（`testLocationPolicy.test.mjs` 会拦）。

例外：`tests/scripts/conversation/` 是主进程对话链路的集成测试，要用 Node 运行器跑，而 `tests/src/` 下的一律交给 Bun，所以它们不放进 `tests/src/main`。运行时集成只验证 Desktop 的宿主配置、授权、持久化、输出投影与能力绑定；协议修复、上下文整理、goal 生命周期、项目根隔离及配额边界由 Platform 自己的测试负责，不在 Desktop 再逐项启动真实运行时重测。

```bash
# 全部日常回归：逐文件独占进程，最多四路，五分钟内完成
bun run test

# 源码门、lint、格式、顺序类型检查与一次全部日常回归；CI 使用相同入口
bun run check

# macOS ASAR、真实 Electron 重启及浏览器验收，单独串行运行
bun run test -- --native

# 定向运行一个目录或多个文件，也只走同一个批量入口
bun run test -- tests/scripts/checks

# 单个 TypeScript / Bun 测试
bun test ./tests/src/path/to/example.test.ts

# 单个纯 Node 脚本测试
node --test tests/scripts/path/to/example.test.mjs
```

`--native` 包括真实 Electron 的导航稳定性与 PPTX 字形/图表布局；Linux 需显示服务器与字体环境，日常无界面 CI 不启动这些原生验收。

日常 renderer 生命周期回归使用隔离 Vite 和无头 Chromium，运行真实 React hook 与组件，只替换外围端口。首次运行前用 `bun x --no-install playwright install chromium` 准备浏览器；Linux CI 的 tests job 用 `bun x --no-install playwright install --with-deps chromium` 同时准备系统依赖，不依赖开发机缓存。原生 Electron 验收仍走独立入口。

不要按扩展名批量选择运行器：少数 `.mjs` 使用 `bun:test` 或直接导入 TypeScript，必须由 Bun 执行；renderer 边界和大多数脚本测试则必须由 Node 执行。根级 `test` 命令是这条契约的唯一批量入口。

`check` 的共享执行预算为 240 秒，给 CI 的安装和收尾留出余量；单独 `test` 为 280 秒。超时会终止进程树，并以失败报告未完成文件，不把预算耗尽当作通过。架构工具在每次入口只构建一次，`check` 不再另起一轮对话集成。四个类型分区仍按原来的 2GB、45 秒与低 CPU 优先级限制顺序执行。

`.velaros/workspace/checks/tests.json` 保存逐文件运行器、耗时、退出码和失败输出；`quality.json` 保存各门禁耗时与结果。优先依据这些回执优化慢用例，不靠提高超时或扩大跳过清单。

测试先调度较长的集成文件，避免长文件留在队尾时其它工作槽已经空闲。typed lint 也逐分区隔离进程，保持全部规则；JS 与声明文件独立检查，逐分区耗时见同目录的 `lint.json`。

CI 使用 `bun run check -- --scope source` 与 `bun run check -- --scope tests` 两个并行 job，分别运行完整源码门与完整日常回归，各沿用 240 秒预算及五分钟 job 上限。类型分区保持顺序执行，测试只执行一次。
