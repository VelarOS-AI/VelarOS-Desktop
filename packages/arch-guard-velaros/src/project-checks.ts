import { type Check, defineCheck } from '@velaros-ai/arch-guard'

/**
 * VelarOS 项目架构检查适配器。
 *
 * 把 `src/project/architecture*Checks.mjs` 里的项目检查包装成 arch-guard 的 `defineCheck` 实例。
 *
 * 工作流程：
 *  1. 在每次 check.run 前把 rootDir 通过 ARCH_GUARD_ROOT env 注入项目检查模块。
 *  2. 动态 import 对应模块。
 *  3. 构造项目检查需要的文件集合。
 *  4. 把 arch-guard 的 CheckReport 包装成项目检查的 report 接口。
 */

interface ProjectArchitectureContext {
  readonly allSourceFiles: string[]
  readonly allTypeScriptFiles: string[]
  readonly sourceFiles: string[]
}

interface ProjectReportSection {
  add(violation: string): void
  addAll(violations: readonly string[]): void
}

interface ProjectArchitectureReport {
  section(title: string): ProjectReportSection
  add(violation: string): void
}

type ProjectCheckFn = (
  context: ProjectArchitectureContext,
  report: ProjectArchitectureReport
) => void | Promise<void>

interface ProjectCheckSpec {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly verifies: readonly string[]
  readonly tags?: readonly string[]
  readonly moduleSpecifier: string
  readonly exportName: string
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])

/** 构造项目检查所需的 context 形态。 */
function buildProjectArchitectureContext(
  rootDir: string,
  files: { collect(roots: readonly string[], extensions: ReadonlySet<string>): string[] }
): ProjectArchitectureContext {
  const scopedFiles = files.collect(['src', 'packages'], SOURCE_EXTENSIONS)
  const normalizedRoot = rootDir.replaceAll('\\', '/')
  const relativeFiles = scopedFiles.map((file) => ({
    file,
    relative: file.replaceAll('\\', '/').slice(normalizedRoot.length + 1),
  }))
  const sourceFiles = relativeFiles
    .filter(({ relative }) => relative.startsWith('src/'))
    .map(({ file }) => file)
  const packageSourceFiles = relativeFiles
    .filter(({ relative }) => /^packages\/[^/]+\/src\//.test(relative))
    .map(({ file }) => file)
  const allTypeScriptFiles = [...sourceFiles, ...packageSourceFiles]

  return {
    allSourceFiles: allTypeScriptFiles,
    allTypeScriptFiles,
    sourceFiles,
  }
}

function adaptProjectCheck(spec: ProjectCheckSpec): Check {
  return defineCheck({
    id: spec.id,
    title: spec.title,
    description: spec.description,
    verifies: spec.verifies,
    tags: spec.tags ?? ['velaros', 'project'],
    defaultSeverity: 'error',
    async run({ context, report }) {
      process.env.ARCH_GUARD_ROOT = context.rootDir

      const mod = (await import(spec.moduleSpecifier)) as Record<string, any>
      const fn = mod[spec.exportName] as ProjectCheckFn | undefined
      if (typeof fn !== 'function') {
        throw new Error(
          `arch-guard-velaros project check export '${spec.exportName}' not found in ${spec.moduleSpecifier}.`
        )
      }

      const projectContext = context.cache.memo('velaros:project-architecture-context', () =>
        buildProjectArchitectureContext(context.rootDir, context.files)
      )
      const projectReport: ProjectArchitectureReport = {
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

      await fn(projectContext, projectReport)
    },
  })
}

/**
 * VelarOS 项目专属架构检查。
 *
 * 每一项的 id / title / description / verifies 都是当前插件的稳定检查契约。
 */
const VELAROS_PROJECT_CHECK_SPECS: readonly ProjectCheckSpec[] = [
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
      '根 package scripts 是否匹配完整脚本契约，并使用固定外部版本的 arch-guard 检查入口。',
      'Electron 生产构建是否永久关闭 source map，避免发布包泄露源码映射。',
      '根依赖不得重新引入已经被项目策略禁用的外部入口。',
    ],
    tags: ['velaros', 'packages'],
    moduleSpecifier: './project/architecturePackageChecks.mjs',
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
      'business/settings/chat 组件是否直接调用 preload IPC 或越过 facade。',
      'renderer IPC 是否只通过 src/renderer/src/ipc 分组对象表访问 preload。',
      '源码是否绕过 AppError、显式探测全局 undefined，或在 renderer 使用 globalThis 访问浏览器全局。',
      'main 应用 façade 是否把直接 node:fs 文件访问下沉到 storage/infrastructure 或明确的 bounded reader。',
      '运行时代码是否绕过 @velaros-ai/core/utils/FilePersistence 手写 tmp + writeFile + rename 原子持久化。',
      'chat runtime 副作用是否留在对应 runtime effect/helper 文件中。',
      '源码 import 是否使用了项目明确禁用的外部库入口。',
    ],
    tags: ['velaros', 'source'],
    moduleSpecifier: './project/architectureSourceChecks.mjs',
    exportName: 'checkSourceBoundaries',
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
    moduleSpecifier: './project/architectureRendererObjectAssemblyChecks.mjs',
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
    moduleSpecifier: './project/architectureIpcChecks.mjs',
    exportName: 'checkIpcStrongBindings',
  },
  {
    id: 'velaros/renderer-registries',
    title: 'Renderer Registries',
    description:
      'renderer 中需要自动发现或强绑定的页面、tool render、settings、business catalog 必须由清单驱动。',
    verifies: [
      'tool render 是否通过 registrations/*.tool-render.tsx 自动发现，且工具组来自共享清单。',
      'prompt feature menu/runtime 是否从共享 manifest 派生。',
      'page registry、App route、sidebar、settings tabs/guards 是否由同一注册源驱动。',
      'business component catalog 是否与真实文件和 exports 绑定。',
    ],
    tags: ['velaros', 'renderer'],
    moduleSpecifier: './project/architectureRendererRegistryChecks.mjs',
    exportName: 'checkRendererRegistries',
  },
] as const

const velarosProjectChecks: readonly Check[] = VELAROS_PROJECT_CHECK_SPECS.map(adaptProjectCheck)

export { adaptProjectCheck, VELAROS_PROJECT_CHECK_SPECS, velarosProjectChecks }
export type {
  ProjectArchitectureContext,
  ProjectArchitectureReport,
  ProjectCheckFn,
  ProjectCheckSpec,
  ProjectReportSection,
}
