import { defineConfig } from '@velaros-ai/arch-guard'

import velaros from '@velaros/arch-guard-velaros'

/**
 * VelarOS Desktop 仓库的 arch-guard 配置入口。一行 plugin 接管全部检查：公开包的 code-style 通用族、
 * 本仓专属的 velaros/code-style 与架构规则、IPC / 源码分层 / 渲染层注册表等项目检查，以及 docs、i18n、
 * 注释漂移与跨文件重复检查。
 *
 *   bun run scripts:run check:architecture           # 完整跑，输出每条违规
 *   bun run scripts:run check:architecture:fix       # 同上并自动修复确定性样式问题
 *   bun run scripts:run check:architecture:baseline  # 把当前违规写入 .arch-guard/baseline.json
 *
 * 规则清单见 packages/arch-guard-velaros/README.md。
 */
export default defineConfig({
  // 代码风格类规则在 VelarOS plugin 内统一降一级，保留提示但不阻断架构检查。
  rules: {
    'comments/responsibility-comment-drift': { severity: 'warning' },
    'code-style/prefer-boolean-data-attributes': { severity: 'error' },
    'code-style/prefer-conditional-jsx-and': { severity: 'error' },
    // —— 存量债务棘轮门 ——
    // 这些门要拦净新违规，须为 error（plugin 会把 code-style 默认降一级，此处显式钉回）。
    // 存量由 .arch-guard/baseline.json 逐条豁免，只降不升；新增即红。
    'code-style/forbid-double-cast-bridge': { severity: 'error' },
    'code-style/forbid-undefined-coalescing': { severity: 'error' },
    // 单属性条件对象展开（`...(c ? { k: v } : {})` 一族）已全仓清零、零豁免：直接写字段，
    // 键缺席有语义时先构造对象再用 if 赋值。扫描面放宽到全部产品源码根，
    // 见 policies.ts 的 VelarosSinglePropertyConditionalSpreadRoots。
    'code-style/forbid-single-property-conditional-spread': { severity: 'error' },
    // 一行转发门从 info 提牙到 warn（覆盖面已扩到 local const 箭头转发）。
    'code-style/forbid-trivial-function-wrapper': { severity: 'warning' },
    // forbid-explicit-undefined-union / forbid-swallowed-errors 走 plugin 默认降级（error→warning）
    // 作为软性计数门：存量入基线冻结，新增在 CI 日志可见但不硬拦（避免误伤边界注解 / 真 fallback）。
  },
  files: {
    // 架构检查只覆盖项目源码：应用 src + monorepo packages。
    // scripts/docs 等入口由各自测试或文档检查负责，不进入项目架构规则。
    roots: ['src', 'packages'],
    // JS/MJS 多为工具脚本、构建产物或发布入口，避免被 TS 项目架构规则误扫。
    extensions: ['.ts', '.tsx'],
    excludePatterns: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/artifacts/**',
      '**/coverage/**',
      '**/*.d.ts',
      '**/*.generated.*',
      '**/generated/**',
      '**/fixtures/**',
      '**/fixture/**',
      '**/mocks/**',
      '**/mock/**',
      '**/__tests__/**',
      '**/test/**',
      '**/tests/**',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.spec.tsx',
      // VelarOS 私有规则包有独立约束，不套用 Desktop 项目架构规则。
      'packages/arch-guard-velaros/**',
      // IPC 契约和第三方声明/全局声明属于生成或环境适配层。
      'packages/ipc/src/contracts.ts',
      'packages/*/src/velaros-globals.d.ts',
    ],
  },
  plugins: [velaros()],
})
