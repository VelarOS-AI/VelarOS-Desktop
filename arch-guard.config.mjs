import { defineConfig } from '@velaros/arch-guard'
import velaros from '@velaros/arch-guard-velaros'

/**
 * VelarOS Desktop 仓库的 arch-guard 配置入口。
 *
 * 一行 plugin 接管全部检查：
 *   - 21 条 velaros/code-style/*（拆自旧的 monolithic code-style-guardrails，并新增 prefer-early-return / forbid-redundant-else-after-return / forbid-useless-conditional 三条优雅性规则）
 *   - 4 条原生 velaros 架构规则（model provider bindings、centralized runtime config、shared-core single source、renderer styles）
 *   - 5 条剩余 velaros legacy 业务规则（IPC、source layer boundaries、object assembly、renderer registries、publishable package boundaries）
 *   - docs / i18n / comments / packages 等 VelarOS-hosted 策略型 checks
 *   - 1 条 core 通用重复代码块检查 duplication/cross-file
 *
 * 常用命令（已在 root package.json 中暴露为 npm scripts；开发期通过 `bun --conditions=source`
 * 直接加载 packages/arch-guard 与 packages/arch-guard-velaros 源码；打包/发布时再构建 dist）：
 *   bun run check:architecture            # 完整跑，输出每条违规
 *   bun run check:architecture:fix        # 同上并尝试自动修复（亦可用 CLI `--fix` 或配置项 `fix: true`）
 *   bun run check:architecture:verify     # CI / AI agent 友好的一行总结
 *   bun run check:architecture:list       # 列出所有已注册 check
 *   bun run check:architecture:baseline   # 跑一遍并把所有违规写入 .arch-guard/baseline.json
 *
 * 自动修复（可选，默认关闭）：
 *   fix: true
 *   // 或仅关闭某条的 autofix：rules: { 'imports/require-barrel-imports': { fix: false } }
 *
 * 按需关闭某条 check：
 *   rules: {
 *     'velaros/code-style/require-class-comment': false,        // 完全关掉
 *     'velaros/code-style/forbid-raw-timers':   { severity: 'warning' },  // 降级
 *   },
 *
 * 需要整体关闭项目专属架构规则时：
 *   plugins: [velaros({ includeProjectArchitectureChecks: false, includeLegacyVelarosChecks: false })],
 *
 * 还想临时屏蔽某条 monolithic legacy check 内的一段时（剩余 5 条 legacy）：
 *   rules: {
 *     'velaros/source-layer-boundaries': {
 *       suppressSections: ['Renderer IPC discipline'],
 *     },
 *   },
 *
 * 详细规则列表见 packages/arch-guard-velaros/README.md。
 */
export default defineConfig({
  // 注释和分支风格为建议级别（引擎里仅 severity: error 会 fail；此处显式写出便于查阅）
  rules: {
    'comments/responsibility-comment-drift': { severity: 'warning' },
    'velaros/code-style/require-chinese-comments': { severity: 'warning' },
    'velaros/code-style/require-class-comment': { severity: 'warning' },
    'velaros/code-style/require-public-method-comment': { severity: 'warning' },
    'velaros/code-style/prefer-table-branching': { severity: 'info' },
  },
  files: {
    roots: ['src', 'packages'],
    extensions: ['.ts', '.tsx', '.js', '.mjs'],
    excludePatterns: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/out/**',
      '**/coverage/**',
    ],
  },
  plugins: [velaros()],
})
