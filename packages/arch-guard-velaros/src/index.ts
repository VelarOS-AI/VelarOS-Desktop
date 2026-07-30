import { type Check, definePlugin, type SeverityLevel } from '@velaros-ai/arch-guard'
import { createCodeStyleDefaults } from '@velaros-ai/arch-guard/checks/code-style'
import { crossFileDuplication, duplicationChecks } from '@velaros-ai/arch-guard/checks/duplication'

import { architectureChecks } from './checks/architecture'
import { velarosCodeStyleChecks, velarosProjectCodeStyleChecks } from './checks/code-style'
import { codeStyleChecks } from './checks/generic/code-style'
import { commentsChecks, responsibilityCommentDrift } from './checks/generic/comments'
import {
  docsChecks,
  markdownLinkIntegrity,
  markdownPathLowercase,
  moduleDocsIndex,
} from './checks/generic/docs'
import { i18nChecks, localeKeyParity } from './checks/generic/i18n'
import { importsChecks } from './checks/generic/imports'
import { dependencyVersionConsistency, packagesChecks } from './checks/generic/packages'
import { velarosPromptChecks } from './checks/prompts'
import { legacyVelarosChecks } from './legacy-bridge'
import { VelarosPaths } from './paths'
import {
  VelarosAliases,
  VelarosBarrelImports,
  VelarosCodeStyleFrontendRoots,
  VelarosCodeStylePerCheckOptions,
  VelarosCodeStylePortablePrefixes,
  VelarosCodeStyleRuntimeRoots,
  VelarosCodeStyleScanRoots,
  VelarosCodeStyleSkipPatterns,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
  VelarosPackageReadmeRequiredSections,
  VelarosResponsibilityCommentDriftRules,
} from './policies'

interface VelarosPluginOptions {
  /**
   * 是否注册已拆成原生 defineCheck 的 VelarOS 项目架构检查。
   * 默认跟随 includeLegacyVelarosChecks；这样旧配置里把 legacy 关掉时，不会突然留下迁出的同源规则。
   */
  includeProjectArchitectureChecks?: boolean
  /**
   * 是否注册 VelarOS 剩余的历史架构检查（IPC / renderer registries / object assembly 等）。
   * 默认 true。关掉后只剩 VelarOS-hosted policy pack + 新版 code-style 拆分。
   */
  includeLegacyVelarosChecks?: boolean
  /**
   * 是否注册 code-style 规则集（公开包通用族 + 本插件专属族）。
   * 默认 true。这些 check 替代了旧的 `velaros/code-style-guardrails` 单体。
   */
  includeVelarosCodeStyleChecks?: boolean
  /**
   * 是否把 VelarOS-hosted policy check pack 全部一并注册到 plugin.checks。
   * 默认 false——多数 policy pack 与历史检查覆盖面重叠，同时启用会重复报告。
   * 若你只想启用部分 policy check，请用下方的精细化开关。
   */
  bundleBuiltinChecks?: boolean
  /**
   * 是否注册 packages/dependency-version-consistency check。默认 true。
   * 这条 policy check 与 legacy 检查不重叠，直接享受其价值。
   */
  enableDependencyVersionConsistency?: boolean
}

const CodeStyleSeverityDowngrade: Record<SeverityLevel, SeverityLevel> = {
  error: 'warning',
  warning: 'info',
  info: 'info',
  off: 'off',
}

function isCodeStyleCheck(check: Check): boolean {
  return check.tags?.includes('code-style') === true || check.id.includes('/code-style/')
}

function downgradeCodeStyleSeverity(check: Check): SeverityLevel {
  return CodeStyleSeverityDowngrade[check.defaultSeverity ?? 'error']
}

function buildCodeStyleSeverities(checks: readonly Check[]): Record<string, SeverityLevel> {
  return Object.fromEntries(
    checks.filter(isCodeStyleCheck).map((check) => [check.id, downgradeCodeStyleSeverity(check)])
  )
}

/**
 * VelarOS arch-guard plugin 工厂。
 *
 * 该 plugin 的核心任务：
 *  1. 把项目坐标、forbidden imports、layer 规则、注释漂移规则等"配置"注入到 VelarOS-hosted policy checks 的 defaults
 *     （供未来开启完整 policy pack 时使用）。
 *  2. 注册 VelarOS 项目架构检查。已拆出的原生 checks 直接位于 src/checks/architecture；
 *     尚未拆完的历史检查通过 legacy-bridge 适配 src/legacy/architecture*.mjs。
 *
 * 用户在 arch-guard.config 中:
 *   ```ts
 *   import velaros from '@velaros/arch-guard-velaros'
 *   export default { plugins: [velaros()] }
 *   ```
 */
function velarosPlugin(options: VelarosPluginOptions = {}) {
  const includeLegacyChecks = options.includeLegacyVelarosChecks !== false
  const includeProjectArchitecture = options.includeProjectArchitectureChecks ?? includeLegacyChecks
  const includeVelarosCodeStyle = options.includeVelarosCodeStyleChecks !== false
  const bundleBuiltins = options.bundleBuiltinChecks === true
  const enableDepVersions = options.enableDependencyVersionConsistency !== false

  const projectChecks = [
    ...(includeProjectArchitecture ? architectureChecks : []),
    ...(includeLegacyChecks ? legacyVelarosChecks : []),
    ...(includeVelarosCodeStyle ? velarosCodeStyleChecks : []),
    ...velarosPromptChecks,
    // 这些 policy checks 与 VelarOS 旧 legacy 检查行为等价，已正式迁移过来取代之：
    //  - 旧 velaros/docs-harness   → docs/* 三件套
    //  - 旧 velaros/renderer-i18n-parity → i18n/locale-key-parity
    //  - 旧 velaros/responsibility-comment-drift → comments/responsibility-comment-drift
    //  - 旧 velaros/code-duplication → duplication/cross-file
    // 项目坐标和规则数据都在下方 defaults 中一并注入。
    markdownLinkIntegrity,
    markdownPathLowercase,
    moduleDocsIndex,
    localeKeyParity,
    responsibilityCommentDrift,
    crossFileDuplication,
  ]
  const projectCheckIds = new Set(projectChecks.map((check) => check.id))

  const builtinChecks = bundleBuiltins
    ? [
        ...importsChecks,
        ...packagesChecks,
        ...i18nChecks,
        ...docsChecks,
        ...codeStyleChecks,
        ...commentsChecks,
        ...duplicationChecks,
      ].filter((check) => !projectCheckIds.has(check.id))
    : []

  // 即使不开 bundleBuiltinChecks，也可以单独启用与 legacy 不重叠的高价值 policy check。
  const standaloneChecks =
    !bundleBuiltins && enableDepVersions ? [dependencyVersionConsistency] : []

  const checks = [...projectChecks, ...builtinChecks, ...standaloneChecks]

  return definePlugin({
    name: '@velaros/arch-guard-velaros',
    checks,
    severities: buildCodeStyleSeverities(checks),
    defaults: {
      // 公开包的 code-style 规则集只认 options 注入的仓库坐标；这里一次声明、扇出到全部规则。
      ...createCodeStyleDefaults({
        scope: {
          scanRoots: VelarosCodeStyleScanRoots,
          runtimeRoots: VelarosCodeStyleRuntimeRoots,
          frontendRoots: VelarosCodeStyleFrontendRoots,
          portableLibraryPrefixes: VelarosCodeStylePortablePrefixes,
          skipPatterns: VelarosCodeStyleSkipPatterns,
        },
        perCheck: {
          ...VelarosCodeStylePerCheckOptions,
          // 本仓专属那几条同样吃这套坐标（它们复用公开包的共享收集器）。
          ...Object.fromEntries(velarosProjectCodeStyleChecks.map((check) => [check.id, {}])),
        },
      }),
      'imports/forbidden-imports': {
        entries: VelarosForbiddenImports,
      },
      'imports/require-barrel-imports': {
        entries: VelarosBarrelImports,
      },
      'imports/layer-boundaries': {
        aliases: VelarosAliases,
        layers: VelarosLayers,
        rules: VelarosLayerRules,
        include: ['apps/desktop/src/**/*.{ts,tsx}', 'packages/*/src/**/*.{ts,tsx}'],
      },
      'packages/exports-contract': {
        packagesDir: VelarosPaths.packagesDir,
      },
      'packages/readme-sections': {
        packagesDir: VelarosPaths.packagesDir,
        requireSections: VelarosPackageReadmeRequiredSections,
      },
      'packages/internal-dependencies': {
        packagesDir: VelarosPaths.packagesDir,
        internalScope: '@velaros/',
      },
      'packages/dependency-version-consistency': {
        packagesDir: VelarosPaths.packagesDir,
        ignoreScopes: ['@velaros/'],
        // `@velaros-ai/workspace` 是可独立发布给外部消费者的包，typescript 故意用更宽的 ^5.0.0
        // 作为下限，避免下游不得不升级到精确次版本；不算 monorepo "漂移"。
        ignoreDependencies: ['typescript'],
      },
      'i18n/locale-key-parity': {
        messagesDir: VelarosPaths.rendererI18nMessagesDir,
        canonicalLocale: 'zh-CN',
      },
      'docs/markdown-link-integrity': {
        docsDirs: [VelarosPaths.docsDir],
      },
      'docs/markdown-path-lowercase': {
        docsDirs: [VelarosPaths.docsDir],
      },
      'docs/module-docs-index': {
        indexFile: VelarosPaths.modulesDocsIndexFile,
        moduleDir: VelarosPaths.modulesDocsDir,
      },
      // 注：VelarOS-hosted generic/code-style/* 不在 defaults 中注入；
      // 本仓走「公开包 code-style/* 通用族 + 本插件 velaros/code-style/* 专属族」的组合。
      'comments/responsibility-comment-drift': {
        rules: VelarosResponsibilityCommentDriftRules,
        roots: ['apps/desktop/src', 'packages'],
      },
      'duplication/cross-file': {
        roots: ['apps/desktop/src', 'packages'],
        // 旧 legacy duplication 使用 24 行窗口；保持一致以避免误差过大。
        windowSize: 24,
        minLineLength: 30,
        exclude: [
          '**/*.test.ts',
          '**/__tests__/**',
          '**/*.d.ts',
          'apps/desktop/src/preload/**',
          'apps/desktop/src/renderer/src/i18n/messages/**',
          'packages/ipc/src/contracts.ts',
          'apps/desktop/src/main/**/Ipc.ts',
        ],
      },
    },
    validate({ rootDir }) {
      // 这里只做轻量校验，避免插件 import 阶段就触发昂贵 IO。
      if (!rootDir) {
        throw new Error('@velaros/arch-guard-velaros: rootDir is required.')
      }
    },
  })
}

export default velarosPlugin
export { VelarosPaths, velarosPlugin }
export {
  architectureChecks,
  browserCompositionBoundary,
  capabilityOwnershipBoundary,
  centralizedRuntimeConfig,
  memoryProductBoundary,
  modelProviderBindings,
  rendererPortablePackageBoundary,
  rendererStyles,
  sharedCoreSingleSource,
  toolFileBoundaries,
  workbenchProductBoundary,
  workstreamOwnership,
} from './checks/architecture'
export {
  VelarosAliases,
  VelarosAppSharedImplementationAllowlist,
  VelarosAppSharedImportAllowlist,
  VelarosBarrelImports,
  VelarosCanonicalCoreDirectImports,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
  VelarosNoTailwindMarker,
  VelarosPackageReadmeRequiredSections,
  VelarosResponsibilityCommentDriftRules,
} from './policies'
