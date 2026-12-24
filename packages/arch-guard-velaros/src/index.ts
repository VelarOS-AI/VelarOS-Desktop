import { architectureChecks } from './checks/architecture'
import { velarosCodeStyleChecks, velarosProjectCodeStyleChecks } from './checks/code-style'
import { markdownLinkIntegrity } from './checks/generic/docs/markdownLinkIntegrity'
import { markdownPathLowercase } from './checks/generic/docs/markdownPathLowercase'
import { localeKeyParity } from './checks/generic/i18n/localeKeyParity'
import { forbiddenImports } from './checks/generic/imports/forbiddenImports'
import { layerBoundaries } from './checks/generic/imports/layerBoundaries'
import { dependencyVersionConsistency } from './checks/generic/packages/dependencyVersionConsistency'
import { createCodeStyleDefaults } from '@velaros-ai/engineering/guard/checks/code-style'
import { crossFileDuplication } from '@velaros-ai/engineering/guard/checks/duplication'
import { defineCheck, definePlugin } from '@velaros-ai/engineering/guard'
import { readProjectSourceAliases, toArchGuardAliases } from './project/architectureAliases.mjs'
import { VelarosPaths } from './paths'
import {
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

/**
 * VelarOS arch-guard plugin：注册本仓的全部检查（架构与项目检查、code-style、进程分层与导入、
 * 文档、i18n、依赖版本、跨文件重复），并把项目坐标与 `policies.ts` 的策略数据注入各检查的 defaults。
 * code-style 规则按本地规则的默认级别执行（全仓已清零）；要放宽的在根目录 `arch-guard.config.mjs` 里改。
 */
function velarosPlugin() {
  const projectLayerBoundaries = defineCheck({
    ...layerBoundaries,
    run({ context, report }) {
      const options = Object.hasOwn(context.options, 'aliases')
        ? context.options
        : {
            ...context.options,
            aliases: toArchGuardAliases(context.rootDir, readProjectSourceAliases(context)),
          }
      return layerBoundaries.run({ context: { ...context, options }, report })
    },
  })
  const checks = [
    ...architectureChecks,
    ...velarosProjectChecks,
    ...velarosCodeStyleChecks,
    forbiddenImports,
    projectLayerBoundaries,
    markdownLinkIntegrity,
    markdownPathLowercase,
    localeKeyParity,
    dependencyVersionConsistency,
    crossFileDuplication,
  ]

  return definePlugin({
    name: '@velaros/arch-guard-velaros',
    checks,
    defaults: {
      // 本包的 code-style 规则集只认 options 注入的仓库坐标；这里一次声明、扇出到全部规则。
      ...createCodeStyleDefaults({
        scope: {
          scanRoots: VelarosCodeStyleScanRoots,
          runtimeRoots: VelarosCodeStyleRuntimeRoots,
          frontendRoots: VelarosCodeStyleFrontendRoots,
          portableLibraryPrefixes: VelarosCodeStylePortablePrefixes,
        },
        perCheck: {
          ...VelarosCodeStylePerCheckOptions,
          // 本仓专属那几条同样吃这套坐标（它们复用引擎的共享收集器）。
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
      'imports/layer-boundaries': {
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
export { VelarosPaths }
export {
  architectureChecks,
  mainBundlePlatformPackages,
  modelRuntimeComposition,
  rendererStyles,
  sharedCoreSingleSource,
} from './checks/architecture'
export * from '@velaros-ai/engineering/guard'
export {
  VelarosAppSharedImplementationAllowlist,
  VelarosForbiddenImports,
  VelarosLayerRules,
  VelarosLayers,
  VelarosNoTailwindMarker,
  VelarosPackageReadmeRequiredSections,
} from './policies'
