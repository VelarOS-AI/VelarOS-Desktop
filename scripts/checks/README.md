# Checks

这个目录统一管理仓库级检查脚本。

## 入口

- `index.mjs`：架构检查入口，支持 `--list` 查看当前检查目录。
- `architecture.mjs`：兼容旧路径的轻量转发入口。
- `componentLibraryDocsFreshness.mjs`：组件库公开组件变更后的文档/API 新鲜度检查。
- `migrations.mjs`：数据库 migration 版本连续性检查。

## Architecture 组织方式

架构检查由 `architectureChecks.mjs` 作为顶部配置表统一装配。每个检查项直接绑定函数：

```js
defineArchitectureCheck({
  title: 'IPC Strong Bindings',
  description: '...',
  verifies: ['...'],
  run: checkIpcStrongBindings,
})
```

维护规则：

- 不用字符串 id 关联检查和违规结果，`run` 必须直接引用检查函数。
- 同一领域的规则合并成一个检查入口，例如 IPC 相关规则统一放在 `checkIpcStrongBindings`。
- 一个检查入口内部用 `report.section('...')` 细分具体违规类型。
- `verifies` 必须写清楚这个检查到底如何判断，`node scripts/checks/index.mjs --list` 会直接展示这些说明。
- 新增领域检查时，优先新增一个 `architecture*Checks.mjs` 模块，并在 `architectureChecks.mjs` 中登记。

## 文件分区

- `architectureRunner.mjs`：检查模型、目录校验、输出格式。
- `architectureContext.mjs`：运行时共享上下文。
- `architecturePaths.mjs`：仓库路径常量。
- `architecturePolicies.mjs`：跨检查共享的策略表。
- `architectureFileUtils.mjs` / `architectureImportUtils.mjs` / `architectureTsUtils.mjs`：按能力分组的工具函数。
- `architecture*Checks.mjs`：按领域分组的具体检查逻辑。
