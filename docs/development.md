# 开发

## 准备：链接 Platform 与 UI

Desktop 通过 `bun link` 消费本机的 Platform 与 UI 仓（`package.json` 里是 `link:@velaros-ai/*`）。首次准备：

```sh
# VelarOS-UI 根目录（仓根就是 @velaros-ai/ui 包）
bun run build && bun link

# VelarOS-Platform 根目录
node scripts/build/buildPackageTopology.mjs --for @velaros-ai/velaros
(cd packages/velaros && bun link)
(cd packages/model && bun link)
(cd packages/script && bun link)
(cd packages/core && bun link)
(cd packages/agent && bun link)
(cd packages/kernel && bun link)

# Desktop 根目录
bun install
```

Desktop 只消费这些包的公开 dist：改了 Platform 或 UI 要先在对应仓重新构建。`bun run build:incremental` 按依赖顺序构建已链接的 Platform 包与 Desktop，输入没变的步骤跳过。

## 日常命令

| 命令                                | 说明                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `bun run dev`                       | 快速构建 main/preload，启动 renderer 的 Vite dev server 与 Electron；main 改动只重建，输入 `r` 重启 |
| `bun run scripts:run dev:auto`      | 同上，main/preload 改动后自动重启 Electron                                                          |
| `bun run scripts:run dev:sourcemap` | 带 main/preload sourcemap 启动                                                                      |
| `bun run scripts:run dev:smoke`     | 启动开发版并确认页面能加载                                                                          |
| `bun run typecheck`                 | 顺序检查四个类型分区（node、node-tests、web、web-tests），全量约 5 秒                               |
| `bun run test`                      | 逐文件跑全部回归测试（按测试自身契约选 Node 或 Bun）                                                |
| `bun run check`                     | 提交前的完整门禁：arch-guard、各检查脚本与类型检查                                                  |
| `bun run scripts:help`              | 列出全部根命令与用途                                                                                |

开发版数据根是仓库的 `.velaros/data`，与正式安装版互不影响；再次 `bun run dev` 会先结束已有的开发版。

## 测试

测试放在 `tests/`，路径镜像被测代码（`tests/src/...`、`tests/scripts/...`）。单个文件：

```sh
bun test ./tests/src/path/to/example.test.ts
node --test tests/scripts/path/to/example.test.mjs
```

整目录一次跑会跨文件串 mock，结论以逐文件运行（`bun run test`）为准。读源文件做正则断言的测试不进类型分区，改签名或删分支后要把相关测试逐个跑一遍。

Skill 的平台合同和示例在 Platform 的 `docs/architecture/skill-runtime.md` 与 `examples/skills/`。桌面接缝验证包括：`SkillEnvironment.test.ts` 的真实 Node/npm 安装与回滚、`SkillEnvironmentOwner.test.ts` 的后台任务租约、`IpcLifecycle.test.ts` 的来源及参数检查与取消、`runtime.test.mjs` 的主聊天发现、导入、能力执行及按会话选择与授权隔离，以及 `script-packaged.test.mjs` 的真实 ASAR 安装、环境重开和撤权。界面可在隔离数据根下打开 `#/settings?tab=skills` 验证，安装库变更应直接刷新当前页面；在聊天框「+」选择 Skill，发送和排队携带固定版本与授权快照。

## 门禁

`bun run check` 依次跑：主进程分层（`check:main-runtime-boundary`）、arch-guard（`check:architecture`）、脚本规范与根命令合同、类型分区门、流恢复、兄弟仓源码引用、渲染层 Agent/Model 边界、对话运行时用例、死导出、走不到的源文件、未用文案键、样式类两头对齐、归一化键覆盖、IPC 两侧对齐、IPC 风险分级、静默吞错棘轮、主进程用户文案棘轮、lint、格式，最后是全部类型检查。各脚本的判据见 `scripts/checks/README.md`，arch-guard 规则见 `packages/arch-guard-velaros/README.md`。

- 棘轮基线只准缩小：修掉存量后用对应的 `:update` 命令收紧，别用它把新违规抬进基线。
- arch-guard 的 code-style 规则按默认级别拦截，全仓已清零。规则确实不适用的地方写 `// @arch-guard:suspend <规则> 理由：…`；它管其后三十来行内的同一规则，所以紧贴着放。
- 格式化用 Prettier：提交前跑 `bun run format`，`check:format` 在 `check` 里守着（`.prettierignore` 排除测试夹具、docs 与 Markdown）。`git config blame.ignoreRevsFile .git-blame-ignore-revs` 让 blame 跳过整仓格式化那次提交。

## 验证改动

- **类型与门禁**：`bun run typecheck`、`bun run scripts:run check:architecture`，以及改动相关的检查脚本。
- **构建**：`node_modules/.bin/electron-vite build` 后 `node scripts/build/verifyElectronOutput.mjs`。
- **真实运行**：`bun run scripts:run dev:smoke`，或以 `--remote-debugging-port` 启动已构建的应用，经 CDP 在渲染进程里执行检查脚本、截图；不要接管用户屏幕。
- **构建产物能不能起来**：开发服务器不分块，只在打包产物里出的毛病（分块的执行顺序、懒加载）`dev:smoke` 看不到。构建后跑 `VELAROS_DATA_ROOT=<临时目录>/data VELAROS_SHARED_DATA_ROOT=<临时目录>/shared VELAR_HOOKS_PORT=0 node_modules/.bin/electron . --velaros-mac-launch-smoke-test`：界面渲染出内容才打印 `VELAROS_MAC_LAUNCH_SMOKE_OK` 并以 0 退出，界面空白以 1 退出。三个变量都要给：数据根隔离本机数据与单实例锁，共享根隔离各产品共用的登录态（不给就是拿真实账号启动），端口 0 避开正在运行的应用占着的 Hook 端口。开发版开着的时候到单独的 worktree 里构建，别和它抢 `build/electron`。
- **驱动运行中的应用**：`node scripts/tools/velar-hooks.mjs <命令>` 发任务、看状态、批准、截图，详见 [headless-driving.md](./headless-driving.md)。测试会话是真会话，测完删掉。

## 提交

提交前逐项核对暂存集（`git status`、`git diff --cached --stat`），只暂存本次改动；不要用 stash。提交信息首行是 `type(scope): 简述`，正文说清为什么。推送由用户决定。
