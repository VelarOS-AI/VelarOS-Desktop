# Checks

这个目录现在只放仓库级的两个轻量检查脚本——**架构检查已经全部迁到 `@velaros/arch-guard` 包里**，不要再往这里加 architecture 相关的 `.mjs`。

## 当前入口

| 脚本                                | 用途                                                                                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `componentLibraryDocsFreshness.mjs` | 组件库公开组件变更后，校验 README/API/示例文档是否同步刷新。由 `bun run scripts:run component-library:docs` 调用。                                 |
| `migrations.mjs`                    | 数据库 migration 版本号连续性 + 命名规范校验。由 `bun run scripts:run check:migrations` 调用。                                                     |
| `scriptPurposeComments.mjs`         | 校验 `scripts` 下的 `.mjs` 或 `.js` 是否符合 JS-only、顶部用途说明、禁止原型扩展/全局对象接入的规范。由 `bun run scripts:run check:scripts` 调用。 |

## 架构检查在哪里

仓库的全部架构 / 代码风格 / 包边界检查已经统一到 `@velaros/arch-guard` 引擎 + `@velaros/arch-guard-velaros` 项目插件，配置入口是根目录的 [`arch-guard.config.mjs`](../../arch-guard.config.mjs)。

不要再在 `scripts/checks/` 下新增 `architecture*.mjs`——历史上的 monolithic 入口 (`index.mjs` / `architectureRunner.mjs` / 19 个 `architecture*Checks.mjs`) 已经在迁移完成后整体删除。新增 / 修改架构检查请去：

- 通用、可复用规则 → [`packages/arch-guard/src/checks/`](../../packages/arch-guard/src/checks)（写成 `defineCheck` 单元，跟着 generic pack 走）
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
