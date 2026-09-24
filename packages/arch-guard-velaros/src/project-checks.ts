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
  /** 应用 `src/` 与各包 `src/` 下纳入扫描的 TS 源码。 */
  readonly allTypeScriptFiles: string[]
  /** 其中属于应用 `src/` 的部分。 */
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

  return {
    allTypeScriptFiles: [...sourceFiles, ...packageSourceFiles],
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
      'package.json name/description/files/main/types/build/prepack/exports 与 README 的职责、公开入口、边界段是否满足发布规范。',
      'main 与各包之间的 @velaros/* import 是否由目标包 exports 暴露，并在依赖表中声明。',
      '包源码与清单不得依赖 Desktop 的 renderer/shared 别名或 Electron。',
      '根 devDependency @velaros-ai/arch-guard 是否为版本范围或打 tag 的公开 GitHub 引用。',
      '根依赖不得重新装回已退役的 Platform 包或项目禁用的外部包。',
      'Electron 生产构建是否永久关闭 source map，避免发布包泄露源码映射。',
    ],
    tags: ['velaros', 'packages'],
    moduleSpecifier: './project/architecturePackageChecks.mjs',
    exportName: 'checkPackageBoundaries',
  },
  {
    id: 'velaros/source-layer-boundaries',
    title: 'Source Layer Boundaries',
    description:
      '源码的导出形态、全局与文件访问约定、renderer IPC 门面和组件导入方向必须保持单向、清晰。',
    verifies: [
      '非 index 源码文件是否退化成纯 re-export shim。',
      '是否出现行内 import() 类型引用、title 类 JSX 属性的 `|| undefined`、冗余的可选字符串兜底块。',
      '源码是否绕过 AppError、显式探测全局 undefined，或在 renderer 用 globalThis / 可选链访问浏览器全局与 preload 桥。',
      '运行时代码是否绕过 @velaros-ai/core/utils/FilePersistence 手写 tmp + writeFile + rename 原子持久化。',
      'main 的直接 node:fs 访问是否只在存储设施和已登记的领域存储、宿主适配器里。',
      'renderer 是否只在 src/renderer/src/ipc 内访问 window.electron。',
      'renderer 是否绕过根 barrel 与急加载 barrel，ChatPage 表面的私有钩子是否外泄。',
      'business/settings 组件与 settings 钩子的导入方向，ChatPage 与流式装配根的职责边界。',
      'renderer 运行时 import 是否成环。',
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
      '原始 ipcMain.handle 是否只在 src/main/adapters/ipc 内，ipcMain.on 是否只在 IpcTransport.ts。',
      'IpcChannel、@velaros/ipc contracts、main producer 和 renderer IPC object table 是否互相覆盖。',
      'IpcTransport/IpcEndpoint 是否从 @velaros/ipc 派生 handler args/responses。',
      'preload 是否只暴露窄 IPC 桥，renderer IPC 是否用 RendererIpcApi 与 @electron-toolkit/typed-ipc renderer helper 绑定 contract。',
    ],
    tags: ['velaros', 'ipc'],
    moduleSpecifier: './project/architectureIpcChecks.mjs',
    exportName: 'checkIpcStrongBindings',
  },
  {
    id: 'velaros/renderer-registries',
    title: 'Renderer Registries',
    description: 'renderer 的页面与提示特性白名单必须由单一清单驱动。',
    verifies: [
      'page registry、App route、sidebar 是否由 pages/registry/pageDefinitions.tsx 同一注册源驱动。',
      '流事件里开启的提示特性是否按 DesktopPluginPromptFeatures 白名单过滤。',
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
