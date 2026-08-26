# Checks

这个目录现在只放仓库级的轻量检查脚本（含构造级探针）——**架构检查已经全部迁到 `@velaros/arch-guard` 包里**，不要再往这里加 architecture 相关的 `.mjs`。

## 当前入口

| 脚本                        | 用途                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrations.mjs`            | 数据库 migration 版本号连续性 + 命名规范校验。由 `bun run scripts:run check:migrations` 调用。                                                                                                                                                                                                                                                                                                                                                                                                  |
| `scriptPurposeComments.mjs` | 校验 `scripts` 下的 `.mjs` 或 `.js` 是否符合 JS-only、顶部用途说明、禁止原型扩展/全局对象接入的规范。由 `bun run scripts:run check:scripts` 调用。                                                                                                                                                                                                                                                                                                                                              |
| `agentModWiring.mjs`        | 构造级探针：`DesktopAgentModRuntime`（两级注册机 Desktop 宿主面）接线契约——合法/非法 manifest、requiredAxes 拒载、未接线轴诊断、清单不可读降级、builtin 投影同一性、mod 门面四态 + 进程内启停免重启、`skills` 与 `subAgentTypes` 两轴接线（重名本地文件优先 / 停用即消失 / 安全收窄与诊断可见）。零 Electron、IO 全注入，`bun` 直驱源码（含 TS，不建产物）。由 `bun run scripts:run check:agent-mods` 调用；详见 [`docs/desktop-agent-mod-wiring.md`](../../docs/desktop-agent-mod-wiring.md)。 |
| `reactHookDeps.mjs`         | 零容忍：renderer 的 `react-hooks/exhaustive-deps` 必须为 0；确属稳定 ref / 稳定函数 / 细粒度订阅的调用点只能用带原因的局部 disable。兼守「eslint 配置里不许出现别的未登记 warn 级规则」——因为 `lint` 走 `--quiet` 只收 error。由 `bun run scripts:run check:hook-deps` 调用；判据见 [`docs/code-standard.md`](../../docs/code-standard.md) §4.6 与附录 A-15。                                                                                                                                   |
| `deadExports.mjs`           | 零基线硬门：扫描 renderer + main，使用面索引覆盖全仓；只在本文件内使用的命名 `export` 直接报错，`--fix` 可安全去掉。默认导出不进入标识符判定；逃生门 `// check:dead-export-ok <原因>`。由 `bun run scripts:run check:dead-exports` 调用；判据见附录 A-16。                                                                                                                                                                                         |
| `kernelAssembly.mjs`        | 构造级探针：Desktop **进程内 Kernel 组装**（kernel-contract §15 库优先 / HostBridge 退役）——module host 起→`velaros.agent` / `velaros.model` / `velaros.browser` 注册→逐能力调用→dispose 幂等。零 Electron、零 socket、零子进程。由 `bun run scripts:run check:kernel-assembly` 调用。                                                                                                                                                                                                          |
| `settingsRegistryWiring.mjs` | 设置注册表构造级探针：守住 builtin/Mod 同一分区出口、「插件」独立顶层 tab、旧路由重定向与 Mod 设置的激活态/分片存储语义。由 `bun run scripts:run check:settings-registry` 调用。 |
| `normalizeKeyCoverage.mjs`  | 棘轮：`normalize*` 函数**直接 return 的对象字面量**键集必须穷举其声明返回类型的字段集（跨包 `.d.ts` 也跟进去解析）。白名单归一 + 上游可选字段曾经静默吃掉 `folders.json` 的 `memberExecutionBindings`，一次写盘就永久丢数据且零信号。要丢字段就在函数体里写 `// normalize-drop: <字段名> -- <原因>`（理由必填）。存量冻在 `normalizeKeyCoverage.baseline.json`，只准缩小。由 `bun run scripts:run check:normalize-keys` 调用，`check:normalize-keys:update` 收紧基线。 |
| `ipcRiskClassification.mjs` | 安全边界门：`IpcRequestContracts` 里每条 renderer request 通道必须被显式分级——要么在 `HighRiskRendererIpcChannels` 里，要么在 `ipcRiskClassification.lowrisk.json` 里带理由登记；高危通道必须有 zod 参数 schema（把运行期 fail-closed 提前到提交期）；名单里不许出现不存在的通道；来源信任豁免必须带非空理由。低危表是棘轮，只准缩小。由 `bun run scripts:run check:ipc-risk` 调用，`check:ipc-risk:update` 收紧登记表。 |
| `silentCatchRatchet.mjs`    | 棘轮：静默吞错逃生口（`arch-guard:silent-catch-ok` 注释 / `.catch(() => 空值)` / 空 `catch {}`）按「文件 × 类别」冻在 `silentCatchRatchet.baseline.json`，任何一格只准降不准升。补的是 arch-guard 那条 `forbid-swallowed-errors` 降级为 warning 之后留下的缺口——而且 arch-guard 的基线落在被 `.gitignore` 整个忽略的 `.arch-guard/`，仓库里根本没有可提交的冻结点。由 `bun run scripts:run check:silent-catch` 调用，`check:silent-catch:update` 收紧基线。 |

## 架构检查在哪里

仓库的全部架构 / 代码风格 / 包边界检查已经统一到 `@velaros/arch-guard` 引擎 + `@velaros/arch-guard-velaros` 项目插件，配置入口是根目录的 [`arch-guard.config.mjs`](../../arch-guard.config.mjs)。

不要再在 `scripts/checks/` 下新增 `architecture*.mjs`——历史上的 monolithic 入口 (`index.mjs` / `architectureRunner.mjs` / 19 个 `architecture*Checks.mjs`) 已经在迁移完成后整体删除。新增 / 修改架构检查请去：

- 通用、可复用规则 → [VelarOS Arch Guard](https://github.com/Error-Zhang/VelarOS-Arch-Guard) 公共仓库（先发布版本，再升级本仓库固定依赖）
- VelarOS 项目专属规则 → [`packages/arch-guard-velaros/src/checks/`](../../packages/arch-guard-velaros/src/checks)（VelarOS 私有目录结构、IPC 契约、renderer 注册中心等）

CLI 入口（已在根 `package.json` 暴露为 npm scripts）：

```bash
bun run scripts:run check:architecture          # 完整跑，输出所有违规
bun run scripts:run check:architecture:fix      # AI 改完代码后优先跑，自动修复确定性样式问题
bun run scripts:run check:architecture:verify   # CI / AI agent 友好的一行总结
bun run scripts:run check:architecture:list     # 列出所有已注册 check
bun run scripts:run check:architecture:explain  # 解释某条 check 的判定逻辑
bun run scripts:run check:architecture:baseline # 把当前违规全部写入 .arch-guard/baseline.json
```

完整的迁移记录见 [`packages/arch-guard-velaros/README.md`](../../packages/arch-guard-velaros/README.md) 的 _Migration status_ 表。
