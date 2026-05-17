import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, resolve } from 'node:path'

import { type Check, defineCheck } from '@velaros/arch-guard'

/**
 * Legacy architecture-check 适配桥。
 *
 * 把 `src/legacy/architecture*Checks.mjs` 里 `(context, report) => void` 风格的旧检查
 * 包装成 arch-guard 的 `defineCheck` 实例，保留 1:1 行为。
 *
 * 工作流程：
 *  1. 在每次 check.run 前把 rootDir 通过 ARCH_GUARD_ROOT env 注入 legacy 模块。
 *  2. 动态 import 对应的 legacy 模块（只在该 check 真正被执行时加载）。
 *  3. 构造旧版 context（allSourceFiles / allTypeScriptFiles / sourceFiles）。
 *  4. 把 arch-guard 的 CheckReport 包装成旧版 report 接口（section.add(string) / addAll(string[])）。
 */

interface LegacyArchitectureContext {
  readonly allSourceFiles: string[]
  readonly allTypeScriptFiles: string[]
  readonly sourceFiles: string[]
}

interface LegacyReportSection {
  add(violation: string): void
  addAll(violations: readonly string[]): void
}

interface LegacyArchitectureReport {
  section(title: string): LegacyReportSection
  add(violation: string): void
}

type LegacyCheckFn = (
  context: LegacyArchitectureContext,
  report: LegacyArchitectureReport
) => void | Promise<void>

interface LegacyCheckSpec {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly verifies: readonly string[]
  readonly tags?: readonly string[]
  readonly moduleSpecifier: string
  readonly exportName: string
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])
const SCRIPT_SOURCE_EXTENSIONS = new Set(['.js', '.mjs', '.ts', '.tsx'])

/** 为剩余 legacy check 构造它们期望的 context 形态（allSourceFiles / allTypeScriptFiles / sourceFiles）。 */
function buildLegacyArchitectureContext(rootDir: string): LegacyArchitectureContext {
  const srcDir = resolve(rootDir, 'src')
  const packagesDir = resolve(rootDir, 'packages')
  const scriptsDir = resolve(rootDir, 'scripts')

  const sourceFiles = walkDir(srcDir, SOURCE_EXTENSIONS)
  const packageSourceFiles = collectPackageSourceFiles(packagesDir)
  const allTypeScriptFiles = [...sourceFiles, ...packageSourceFiles]
  const scriptFiles = walkDir(scriptsDir, SCRIPT_SOURCE_EXTENSIONS)

  return {
    allSourceFiles: [...allTypeScriptFiles, ...scriptFiles],
    allTypeScriptFiles,
    sourceFiles,
  }
}

function collectPackageSourceFiles(packagesDir: string): string[] {
  if (!existsSync(packagesDir)) return []
  const entries = readdirSync(packagesDir, { withFileTypes: true })
  const collected: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const packageSrc = resolve(packagesDir, entry.name, 'src')
    collected.push(...walkDir(packageSrc, SOURCE_EXTENSIONS))
  }
  return collected
}

function walkDir(dir: string, extensions: ReadonlySet<string>): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  walkDirInto(dir, extensions, out)
  return out
}

const ExcludedDirNames = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage'])

function walkDirInto(dir: string, extensions: ReadonlySet<string>, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    if (ExcludedDirNames.has(entry)) continue
    const full = resolve(dir, entry)
    let stat
    try {
      stat = statSync(full)
    } catch {
      continue
    }
    if (stat.isDirectory()) {
      walkDirInto(full, extensions, out)
      continue
    }
    if (extensions.has(extname(full))) out.push(full)
  }
}

function adaptLegacyCheck(spec: LegacyCheckSpec): Check {
  return defineCheck({
    id: spec.id,
    title: spec.title,
    description: spec.description,
    verifies: spec.verifies,
    tags: spec.tags ?? ['velaros', 'legacy'],
    defaultSeverity: 'error',
    async run({ context, report }) {
      process.env.ARCH_GUARD_ROOT = context.rootDir

      const mod = (await import(spec.moduleSpecifier)) as Record<string, unknown>
      const fn = mod[spec.exportName] as LegacyCheckFn | undefined
      if (typeof fn !== 'function') {
        throw new Error(
          `arch-guard-velaros legacy bridge: export '${spec.exportName}' not found in ${spec.moduleSpecifier}.`
        )
      }

      const legacyContext = buildLegacyArchitectureContext(context.rootDir)
      const legacyReport: LegacyArchitectureReport = {
        section(title) {
          const section = report.section(title)
          return {
            add(message) {
              section.add(message)
            },
            addAll(messages) {
              for (const message of messages) section.add(message)
            },
          }
        },
        add(message) {
          report.add(message)
        },
      }

      await fn(legacyContext, legacyReport)
    },
  })
}

/**
 * 剩余的 VelarOS 历史架构检查（尚未拆成原生 TS defineCheck 的部分）。
 *
 * 每一项的 id / title / description / verifies 都直接来自旧 `architectureChecks.mjs`，
 * 保证 list / explain CLI 输出在迁移前后一致。
 *
 * 已迁移走的：`velaros/code-style-guardrails` → 拆成 packages/arch-guard-velaros/src/checks/code-style/*。
 */
const LEGACY_VELAROS_CHECK_SPECS: readonly LegacyCheckSpec[] = [
  {
    id: 'velaros/publishable-package-boundaries',
    title: 'Publishable Package Boundaries',
    description:
      'packages 必须是职责清晰、可独立发布、通过 package.json exports 暴露能力的 npm 包。',
    verifies: [
      'package.json name/files/main/types/scripts/exports/README 是否满足发布规范。',
      '包之间的 @velaros/* import 是否由目标包 exports 暴露，并在依赖表中声明。',
      'publishable package 源码和 dist 不得反向依赖 Desktop 私有 IPC、renderer alias 或 Electron host 能力。',
      'core 与 agent-runtime 不得混入 Desktop IPC、app 私有资源、system/config/memory 等外部职责。',
      '根 package scripts 是否匹配完整脚本契约，并使用统一 check 子命令和 packages/arch-guard/bin/arch-guard.mjs 入口。',
      'Electron 生产构建是否永久关闭 source map，避免发布包泄露源码映射。',
      '根依赖不得重新引入已经被项目策略禁用的外部入口。',
    ],
    tags: ['velaros', 'packages'],
    moduleSpecifier: './legacy/architecturePackageChecks.mjs',
    exportName: 'checkPackageBoundaries',
  },
  {
    id: 'velaros/source-layer-boundaries',
    title: 'Source Layer Boundaries',
    description: '源码层级、renderer 展示组件和 chat runtime 的职责边界必须保持单向、清晰。',
    verifies: [
      'main/renderer/shared/preload 的跨层 import 是否违反分层规则。',
      'renderer 是否仍通过规范入口导入 i18n、chat feature surface 和 core contracts。',
      '全局 source 下非 index 文件是否退化成纯 re-export shim。',
      'business/settings/component-library/chat 组件是否直接调用 preload IPC 或越过 facade。',
      'renderer IPC 是否只通过 src/renderer/src/ipc 分组对象表访问 preload。',
      '源码是否绕过 AppError、显式探测全局 undefined，或在 renderer 使用 globalThis 访问浏览器全局。',
      'main 应用 façade 是否把直接 node:fs 文件访问下沉到 storage/infrastructure 或明确的 bounded reader。',
      '运行时代码是否绕过 @velaros/core/utils/FilePersistence 手写 tmp + writeFile + rename 原子持久化。',
      'chat runtime 副作用是否留在对应 runtime effect/helper 文件中。',
      '源码 import 是否使用了项目明确禁用的外部库入口。',
    ],
    tags: ['velaros', 'source'],
    moduleSpecifier: './legacy/architectureSourceChecks.mjs',
    exportName: 'checkSourceBoundaries',
  },
  {
    id: 'velaros/centralized-runtime-config',
    title: 'Centralized Runtime Config',
    description:
      '运行时默认值必须收敛到分类配置对象，避免同一阈值、文件名和版本号在业务文件中重复定义。',
    verifies: [
      'src/main/config/AppRuntimeConfig.ts 是否暴露 AppRuntimeConfig.activeContext.storage/governance 分组。',
      'active context 文件名、schema version、治理阈值和默认预算是否只从集中配置读取。',
      '源码中是否重新定义历史 active context 配置常量或硬编码默认预算。',
    ],
    tags: ['velaros', 'config'],
    moduleSpecifier: './legacy/architectureConfigChecks.mjs',
    exportName: 'checkCentralizedRuntimeConfig',
  },
  {
    id: 'velaros/object-assembly',
    title: 'Object Assembly Guardrails',
    description: '大型对象装配必须按职责分组，避免形成横跨多个业务域的扁平总线。',
    verifies: [
      '源码里的大型 typed object literal 是否把 identity/source/usage/governance/runtime 等语义域糊在同一个一级对象里。',
      '大型 *ContextValue interface 是否同时平铺状态和动作字段。',
      'Provider value 是否把大量 state/action 直接铺在一级对象里。',
      'use*PageModel snapshot 是否按展示域分组，而不是把页面所有字段放在一级对象。',
      'renderer 消费端是否把大型 mixed state/action model 重新平铺解构到局部变量。',
    ],
    tags: ['velaros', 'renderer'],
    moduleSpecifier: './legacy/architectureRendererObjectAssemblyChecks.mjs',
    exportName: 'checkRendererObjectAssembly',
  },
  {
    id: 'velaros/ipc-strong-bindings',
    title: 'IPC Strong Bindings',
    description:
      'Desktop IPC 必须由 app-private contract 驱动，main/preload/channel 注册互相覆盖。',
    verifies: [
      'ipcMain.handle/on 是否只通过 typed IPC 基座或允许的 bootstrap 位置注册。',
      'src/main/<module>/Ipc.ts 是否是模块 IPC 注册入口，helper 逻辑是否留在 IpcHelpers.ts。',
      'IpcChannel、@velaros/ipc contracts、main producer 和 renderer IPC object table 是否互相覆盖。',
      'main IPC Base/Registrar 是否从 @velaros/ipc 派生 handler args/responses。',
      'renderer IPC 是否用 RendererIpcApi 与 @electron-toolkit/typed-ipc renderer helper 绑定 contract。',
    ],
    tags: ['velaros', 'ipc'],
    moduleSpecifier: './legacy/architectureIpcChecks.mjs',
    exportName: 'checkIpcStrongBindings',
  },
  {
    id: 'velaros/renderer-registries',
    title: 'Renderer Registries',
    description:
      'renderer 中需要自动发现或强绑定的页面、组件库、tool render、settings、business catalog 必须由清单驱动。',
    verifies: [
      'component-library registry entry 引用的 examples 是否真实存在并导出。',
      'tool render 是否通过 registrations/*.tool-render.tsx 自动发现，且工具组来自共享清单。',
      'prompt feature menu/runtime 是否从共享 manifest 派生。',
      'page registry、App route、sidebar、settings tabs/guards 是否由同一注册源驱动。',
      'component-library preview runtime 和 business component catalog 是否与真实文件/exports/examples 绑定。',
    ],
    tags: ['velaros', 'renderer'],
    moduleSpecifier: './legacy/architectureRendererRegistryChecks.mjs',
    exportName: 'checkRendererRegistries',
  },
  {
    id: 'velaros/model-provider-bindings',
    title: 'Model Provider Bindings',
    description:
      '模型 provider、adapter 和 validation 规则必须从 core manifest 派生，避免散落 provider 字符串。',
    verifies: [
      'core modelProviderManifest 是否绑定 adapterKind 和 validationKind。',
      'core chat provider presets 是否从 provider manifest 和 model catalog 默认值派生。',
      'model-runtime adapter registry 是否从 getModelProviderIdsByAdapterKind 装配 provider。',
      'main ModelService 是否按 validationKind 分支，而不是 switch raw provider literal。',
    ],
    tags: ['velaros', 'model'],
    moduleSpecifier: './legacy/architectureModelChecks.mjs',
    exportName: 'checkModelProviderBindings',
  },
  {
    id: 'velaros/shared-core-single-source',
    title: 'Shared/Core Single Source',
    description: '通用核心实现以 @velaros/core 为源，src/shared 只保留兼容转发或 app 私有协议。',
    verifies: [
      'shared 兼容文件是否只 re-export 对应 @velaros/core public import。',
      '新增 src/shared 文件是否属于 app-only allowlist，避免通用实现继续沉积在 app shared。',
    ],
    tags: ['velaros', 'shared'],
    moduleSpecifier: './legacy/architectureSharedCoreChecks.mjs',
    exportName: 'checkSharedCoreSingleSource',
  },
  {
    id: 'velaros/renderer-styles',
    title: 'Renderer Styles',
    description: 'renderer 样式文件、Tailwind 禁用标记和设计 token 使用范围必须可追踪。',
    verifies: [
      'renderer styles 中是否存在重复 basename 导致 CSS module 归属不清。',
      '标记 @velaros-no-tailwind 的文件是否仍使用 @reference 或 @apply。',
      '--workbench-* token 是否只出现在 workbench 或组件库视觉域。',
      '所有 var(--ui-*) token 是否在 renderer index.css 或 ui-foundation design-tokens.css 中声明。',
      'CSS module class 组合是否统一通过 const cx = StyleUtils.bindCx(styles) 完成。',
    ],
    tags: ['velaros', 'styles'],
    moduleSpecifier: './legacy/architectureStyleChecks.mjs',
    exportName: 'checkRendererStyles',
  },
] as const

/** 把剩余的 legacy 检查打包成 arch-guard Check 数组。 */
const legacyVelarosChecks: readonly Check[] = LEGACY_VELAROS_CHECK_SPECS.map(adaptLegacyCheck)

export { adaptLegacyCheck, LEGACY_VELAROS_CHECK_SPECS, legacyVelarosChecks }
export type {
  LegacyArchitectureContext,
  LegacyArchitectureReport,
  LegacyCheckFn,
  LegacyCheckSpec,
  LegacyReportSection,
}
