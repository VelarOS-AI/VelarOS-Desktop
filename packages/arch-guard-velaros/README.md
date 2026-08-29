# @velaros/arch-guard-velaros

VelarOS Desktop 的项目级 arch-guard 插件。

## Responsibility

本包负责向 `@velaros-ai/arch-guard` 注入 VelarOS Desktop 的项目坐标与规则：

- 路径、别名、分层与禁止导入策略；
- package、i18n、文档与注释规则；
- Desktop 专属架构检查与代码风格检查。

通用引擎和可跨项目复用的检查归 `@velaros-ai/arch-guard`；Desktop 产品规则只在本包维护。

## Public Imports

- `@velaros/arch-guard-velaros`：默认导出 `velarosPlugin`；
- `@velaros/arch-guard-velaros/paths`；
- `@velaros/arch-guard-velaros/policies`。

## Boundary

本包只能依赖 `@velaros-ai/arch-guard` 和构建期 TypeScript，不得依赖 Electron、renderer 或应用运行时代码。它由仓库根目录的 `arch-guard.config.mjs` 在普通 Node 进程中加载。

## Usage

```ts
import { defineConfig } from '@velaros-ai/arch-guard'
import velaros from '@velaros/arch-guard-velaros'

export default defineConfig({
  plugins: [velaros()],
})
```

可用选项：

```ts
velaros({
  includeProjectArchitectureChecks: true,
  includeVelarosCodeStyleChecks: true,
  bundleBuiltinChecks: false,
  enableDependencyVersionConsistency: true,
})
```

项目架构检查位于 `src/checks/architecture` 与 `src/project`。代码风格检查由公开包的通用规则和 `src/checks/code-style` 的 Desktop 专属规则共同组成。

检查中的单个报告区段可以通过规则配置收窄：

```ts
export default defineConfig({
  plugins: [velaros()],
  rules: {
    'velaros/source-layer-boundaries': {
      suppressSections: ['Renderer IPC discipline'],
    },
  },
})
```

构建命令会编译 TypeScript，并把 `src/project/*.mjs` 一并复制到发布目录。
