import { defineConfig } from '@velaros/arch-guard'
import velaros from '@velaros/arch-guard-velaros'

/**
 * VelarOS Desktop 仓库的 arch-guard 配置入口。
 *
 * 一行 plugin 接管全部检查（共 32 条）：
 *   - 15 条 velaros/code-style/*（拆自旧的 monolithic code-style-guardrails，并新增 prefer-early-return / forbid-redundant-else-after-return / forbid-useless-conditional 三条优雅性规则）
 *   - 9 条剩余 velaros 业务规则（IPC、source layer boundaries、object assembly、renderer registries、model provider bindings、centralized runtime config、shared-core single source、publishable package boundaries、renderer styles）
 *   - 6 条复用 generic pack 的 VelarOS 实例（docs/*, i18n/locale-key-parity, comments/responsibility-comment-drift, duplication/cross-file）
 *   - 1 条跨包依赖版本对账 packages/dependency-version-consistency
 *
 * 常用命令（已在 root package.json 中暴露为 npm scripts；执行前会先 build @velaros/arch-guard-velaros，保证 dist/legacy 与 src/legacy 同步）：
 *   bun run check:architecture            # 完整跑，输出每条违规
 *   bun run check:architecture:verify     # CI / AI agent 友好的一行总结
 *   bun run check:architecture:list       # 列出所有已注册 check
 *   bun run check:architecture:baseline   # 跑一遍并把所有违规写入 .arch-guard/baseline.json
 *
 * 按需关闭某条 check：
 *   rules: {
 *     'velaros/code-style/require-class-comment': false,        // 完全关掉
 *     'velaros/code-style/forbid-raw-timers':   { severity: 'warning' },  // 降级
 *   },
 *
 * 还想临时屏蔽某条 monolithic legacy check 内的一段时（剩余 9 条 legacy）：
 *   rules: {
 *     'velaros/source-layer-boundaries': {
 *       suppressSections: ['Renderer IPC discipline'],
 *     },
 *   },
 *
 * 详细规则列表见 packages/arch-guard-velaros/README.md。
 */
export default defineConfig({
  // 分支风格等为建议级别（引擎里仅 severity: error 会 fail；此处显式写出便于查阅）
  rules: {
    'comments/responsibility-comment-drift': { severity: 'warning' },
    'velaros/code-style/require-chinese-comments': { severity: 'warning' },
    'velaros/code-style/require-class-comment': { severity: 'warning' },
    'velaros/code-style/require-public-method-comment': { severity: 'warning' },
    'velaros/code-style/prefer-table-branching': { severity: 'info' },
  },
  files: {
    roots: ['src', 'packages', 'scripts'],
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
