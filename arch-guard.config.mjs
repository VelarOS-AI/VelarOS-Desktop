import * as engine from '@velaros-ai/engineering/guard'
import { hostBoundaryPlugin } from '@velaros-ai/engineering/archGuard'
import velaros from '@velaros/arch-guard-velaros'

/**
 * VelarOS Desktop 仓库的 arch-guard 配置入口。公共引擎加载
 * 本仓专属的 velaros/code-style 与架构规则、IPC / 源码分层 / 渲染层注册表等项目检查，以及进程分层、
 * 导入、docs、i18n、依赖版本与跨文件重复检查。
 *
 *   bun run scripts:run check:architecture      # 完整跑，输出每条违规
 *   bun run scripts:run check:architecture:fix  # 同上并自动修复确定性样式问题
 *
 * 规则清单见 packages/arch-guard-velaros/README.md。
 */
export default engine.defineConfig({
  // code-style 规则按本地规则的默认级别执行（2026-09-28 全仓清零，新代码照写干净；规则确实不适用的地方
  // 用 `@arch-guard:suspend <规则> 理由：…` 写明）。这两条只列出不硬拦：边界注解与真回落里常有合理写法。
  rules: {
    'code-style/forbid-explicit-undefined-union': { severity: 'warning' },
    'code-style/forbid-swallowed-errors': { severity: 'warning' },
  },
  files: {
    // 架构检查只覆盖项目源码：应用 src 与本仓 packages。
    // scripts/docs 等入口由各自测试或文档检查负责，不进入项目架构规则。
    roots: ['src', 'packages'],
    // JS/MJS 多为工具脚本、构建产物或发布入口，避免被 TS 项目架构规则误扫。
    extensions: ['.ts', '.tsx'],
    // 默认已跳过 node_modules、dist、build、coverage 等目录；测试都在根目录 tests/，不在扫描面里。
    excludePatterns: [
      // 声明文件只描述类型，不套用源码规则。
      '**/*.d.ts',
      // VelarOS 私有规则包有独立约束，不套用 Desktop 项目架构规则。
      'packages/arch-guard-velaros/**',
    ],
  },
  plugins: [velaros(), hostBoundaryPlugin(engine)],
})
