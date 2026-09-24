import { type Check, definePlugin, type SeverityLevel } from '@velaros-ai/arch-guard'
import { createCodeStyleDefaults } from '@velaros-ai/arch-guard/checks/code-style'
import { crossFileDuplication } from '@velaros-ai/arch-guard/checks/duplication'

import { architectureChecks } from './checks/architecture'
import { velarosCodeStyleChecks, velarosProjectCodeStyleChecks } from './checks/code-style'
import { markdownLinkIntegrity } from './checks/generic/docs/markdownLinkIntegrity'
import { markdownPathLowercase } from './checks/generic/docs/markdownPathLowercase'
import { localeKeyParity } from './checks/generic/i18n/localeKeyParity'
import { forbiddenImports } from './checks/generic/imports/forbiddenImports'
import { layerBoundaries } from './checks/generic/imports/layerBoundaries'
import { requireBarrelImports } from './checks/generic/imports/requireBarrelImports'
import { dependencyVersionConsistency } from './checks/generic/packages/dependencyVersionConsistency'
import { VelarosPaths } from './paths'
import {
  VelarosAliases,
  VelarosBarrelImports,
  VelarosCodeStyleFrontendRoots,
  VelarosCodeStylePerCheckOptions,
  VelarosCodeStylePortablePrefixes,
  VelarosCodeStyleRuntimeRoots,
  VelarosCodeStyleScanRoots,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
} from './policies'
import { velarosProjectChecks } from './project-checks'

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
 * VelarOS arch-guard plugin：注册本仓的全部检查（架构与项目检查、code-style、进程分层与导入、
 * 文档、i18n、依赖版本、跨文件重复），并把项目坐标与 `policies.ts` 的策略数据注入各检查的 defaults。
 * code-style 规则统一降一级，要拦的在根目录 `arch-guard.config.mjs` 里钉回 error。
 */
function velarosPlugin() {
  const checks = [
    ...architectureChecks,
    ...velarosProjectChecks,
    ...velarosCodeStyleChecks,
    forbiddenImports,
    layerBoundaries,
    requireBarrelImports,
    markdownLinkIntegrity,
    markdownPathLowercase,
    localeKeyParity,
    dependencyVersionConsistency,
    crossFileDuplication,
  ]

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
        },
        perCheck: {
          ...VelarosCodeStylePerCheckOptions,
          // 本仓专属那几条同样吃这套坐标（它们复用公开包的共享收集器）。
          ...Object.fromEntries(velarosProjectCodeStyleChecks.map((check) => [check.id, {}])),
        },
      }),
      'imports/forbidden-imports': {
        entries: VelarosForbiddenImports,
        // 禁掉一个包也禁掉它的全部子路径。
        prefixes: Object.fromEntries(
          Object.entries(VelarosForbiddenImports).map(([specifier, reason]) => [
            `${specifier}/`,
            reason,
          ])
        ),
      },
      'imports/require-barrel-imports': {
        entries: VelarosBarrelImports,
      },
      'imports/layer-boundaries': {
        aliases: VelarosAliases,
        layers: VelarosLayers,
        rules: VelarosLayerRules,
        include: ['src/**/*.{ts,tsx}'],
      },
      'packages/dependency-version-consistency': {
        packagesDir: VelarosPaths.packagesDir,
        ignoreScopes: ['@velaros/'],
      },
      'i18n/locale-key-parity': {
        messagesDir: VelarosPaths.rendererI18nMessagesDir,
        canonicalLocale: 'zh-CN',
      },
      'docs/markdown-link-integrity': {
        docsDirs: [VelarosPaths.docsDir],
        excludedPathPrefixes: [],
      },
      'docs/markdown-path-lowercase': {
        docsDirs: [VelarosPaths.docsDir],
      },
      'duplication/cross-file': {
        roots: ['src', 'packages'],
        // 项目级重复检测使用 24 行窗口。
        windowSize: 24,
        minLineLength: 30,
        exclude: [
          '**/*.test.ts',
          '**/__tests__/**',
          '**/*.d.ts',
          'src/preload/**',
          'src/renderer/src/i18n/messages/**',
          'packages/ipc/src/contracts.ts',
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
  mainBundlePlatformPackages,
  modelRuntimeComposition,
  noEnumDispatchRegression,
  rendererStyles,
  sharedCoreSingleSource,
} from './checks/architecture'
export {
  VelarosAliases,
  VelarosAppSharedImplementationAllowlist,
  VelarosBarrelImports,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
  VelarosNoTailwindMarker,
  VelarosPackageReadmeRequiredSections,
} from './policies'
