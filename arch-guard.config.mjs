import { defineConfig } from '@velaros-ai/arch-guard'

import velaros from '@velaros/arch-guard-velaros'

/**
 * VelarOS Desktop 仓库的 arch-guard 配置入口。
 *
 * 一行 plugin 接管全部检查：
 *   - code-style/*（公开包 @velaros-ai/arch-guard/checks/code-style 的语言级通用族，37 条）
 *   - velaros/code-style/*（本仓专属族 7 条：前后端强转风格、unknown JSON 单源、注入式全局、i18n 文案、ToolContext、AppError、extensions 装载）
 *   - 4 条原生 velaros 架构规则（model provider bindings、centralized runtime config、shared-core single source、renderer styles）
 *   - 5 条剩余 velaros legacy 业务规则（IPC、source layer boundaries、object assembly、renderer registries、publishable package boundaries）
 *   - docs / i18n / comments / packages 等 VelarOS-hosted 策略型 checks
 *   - 1 条 core 通用重复代码块检查 duplication/cross-file
 *
 * 常用命令（公共引擎固定到外部仓库 commit；本仓库只维护 arch-guard-velaros 私有插件）：
 *   bun run check:architecture            # 完整跑，输出每条违规
 *   bun run check:architecture:changed    # 只跑当前 git diff + 未跟踪文件
 *   bun run check:architecture:fix        # 同上并尝试自动修复（亦可用 CLI `--fix` 或配置项 `fix: true`）
 *   bun run check:architecture:changed:fix # 只修当前 git diff + 未跟踪文件
 *   bun run check:architecture:verify     # CI / AI agent 友好的一行总结
 *   bun run check:architecture -- src/main/foo.ts packages/core/src/bar.ts
 *                                          # 按指定文件 / 目录 / glob 跑
 *   bun run check:architecture:list       # 列出所有已注册 check
 *   bun run check:architecture:baseline   # 跑一遍并把所有违规写入 .arch-guard/baseline.json
 *
 * 自动修复（可选，默认关闭）：
 *   fix: true
 *   // 或仅关闭某条的 autofix：rules: { 'imports/require-barrel-imports': { fix: false } }
 *
 * 按需关闭某条 check：
 *   rules: {
 *     'code-style/forbid-raw-timers':   { severity: 'warning' },  // 降级
 *   },
 *
 * 需要整体关闭项目专属架构规则时：
 *   plugins: [velaros({ includeProjectArchitectureChecks: false })],
 *
 * 还想临时屏蔽某条项目检查内的一段时：
 *   rules: {
 *     'velaros/source-layer-boundaries': {
 *       suppressSections: ['Renderer IPC discipline'],
 *     },
 *   },
 *
 * 详细规则列表见 packages/arch-guard-velaros/README.md。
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
      // 仅开发机执行的 Agent Lab / Vite 配置源码，不进入产品 bundle 或产品架构层。
      'src/devtools/**',
      // VelarOS 私有规则包有独立约束，不套用 Desktop 项目架构规则。
      'packages/arch-guard-velaros/**',
      // IPC 契约和第三方声明/全局声明属于生成或环境适配层。
      'packages/ipc/src/contracts.ts',
      'packages/*/src/velaros-globals.d.ts',
    ],
  },
  plugins: [velaros()],
})
