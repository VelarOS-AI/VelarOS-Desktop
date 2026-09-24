# Scripts

`scripts/` 存放仓库级工具脚本。根目录只放本说明和 `generatedPaths.mjs`（生成物目录的单一登记处）；新增脚本放到最贴近用途的子目录。

## 目录分工

| 目录               | 用途                                           |
| ------------------ | ---------------------------------------------- |
| `build/`           | 构建、打包、发布安全检查与安装包收尾。         |
| `checks/`          | 不属于 arch-guard 的轻量仓库检查与测试运行器。 |
| `dev/`             | 本地开发启动（devFast）与 dev smoke。          |
| `maintenance/`     | 低频维护工具（清理无用 i18n key）。            |
| `package-scripts/` | 根命令注册表、帮助输出和命令运行器。           |
| `publishing/`      | 发布候选的规划、打包上传与本机 macOS 发布。    |
| `tools/`           | Velar hooks CLI：从命令行驱动运行中的应用。    |
| `typecheck/`       | 类型检查分区登记、调度与覆盖判定。             |

## 脚本格式规范

`scripts/` 下的可执行脚本只允许使用 `.mjs` 或 `.js`，不要新增 `.ts` 脚本。脚本是仓库维护入口，优先用 Node/Bun 标准 API 和本地 helper，不能接入 VelarOS 的原型扩展、`@velaros-ai/core/extensions` 副作用入口，或通过 `globalThis` 使用全局 helper。

每个 `scripts/**/*.mjs`、`scripts/**/*.js` 文件都必须在顶部写一行用途说明：

```js
// 用途：一句话说明这个脚本做什么。
```

如果文件有 shebang（例如 `#!/usr/bin/env node`），用途说明放在 shebang 后的第一条非空内容。说明需要写给维护者看，避免只写实现细节或重复文件名。

提交前运行：

```bash
bun run scripts:run check:scripts
```

## Root 命令同步

Root package 命令仍然通过 `scripts/package-scripts/full-root-scripts.mjs` 注册，并在 `scripts/package-scripts/registry.mjs` 里写说明。

如果命令暴露在 `package.json`，还必须同步 `packages/arch-guard-velaros/src/project/architecturePackageChecks.mjs` 里的 `ROOT_PACKAGE_SCRIPT_CONTRACT`。
