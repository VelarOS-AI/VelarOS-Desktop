# Scripts

`scripts/` 存放仓库级工具脚本。根目录只保留本说明文件，不直接放可执行脚本；新增脚本必须放到最贴近用途的子目录。

## 目录分工

| 目录                 | 用途                                                         |
| -------------------- | ------------------------------------------------------------ |
| `build/`             | 构建、打包、vendor 生成和 package dist 辅助脚本。            |
| `checks/`            | 不属于 `@velaros/arch-guard` 的轻量仓库检查。                |
| `component-library/` | 组件库生成和维护脚本。                                       |
| `context/`           | context attention replay / benchmark 命令。                  |
| `dev/`               | 本地 Electron、Vite、启动分析和 dev smoke runner。           |
| `maintenance/`       | 清理、本机进程监控和低频维护工具。                           |
| `package-scripts/`   | root script 注册表、帮助输出和脚本运行器。                   |
| `provider-scripts/`  | 本地 provider 注入脚本和示例配置；用途不明确时先确认再删除。 |
| `tools/`             | Agent / tool 审计 CLI 和 Velar hooks 工具(需 VelarOS 全局扩展的测试驱动在仓库根 `tools/`,不在此目录)。 |
| `workspace/`         | workspace package 发布和 preflight 辅助脚本。                |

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

如果命令暴露在 `package.json`，还必须同步 `packages/arch-guard-velaros/src/legacy/architecturePackageChecks.mjs` 里的 `ROOT_PACKAGE_SCRIPT_CONTRACT`。
