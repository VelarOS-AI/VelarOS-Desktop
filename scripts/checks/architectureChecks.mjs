import { checkCodeStyleGuardrails } from './architectureCodeStyleChecks.mjs'
import { checkDocs } from './architectureDocsChecks.mjs'
import { checkRendererI18nParity } from './architectureI18nChecks.mjs'
import { checkIpcStrongBindings } from './architectureIpcChecks.mjs'
import { checkModelProviderBindings } from './architectureModelChecks.mjs'
import { checkPackageBoundaries } from './architecturePackageChecks.mjs'
import { checkRendererRegistries } from './architectureRendererRegistryChecks.mjs'
import { defineArchitectureCheck } from './architectureRunner.mjs'
import { checkSharedCoreSingleSource } from './architectureSharedCoreChecks.mjs'
import { checkSourceBoundaries } from './architectureSourceChecks.mjs'
import { checkRendererStyles } from './architectureStyleChecks.mjs'

/**
 * 架构检查目录。
 *
 * 维护规则：
 * - 新增检查时，先在这里登记 title/description/verifies/run。
 * - `run` 必须直接引用检查函数，不再用字符串 id 关联违规桶。
 * - 同一领域的检查合并成一个入口，内部用 report.section(...) 细分违规。
 * - 具体检查逻辑放在同目录下对应的 architecture*Checks.mjs 文件里。
 */
const ARCHITECTURE_CHECKS = [
  defineArchitectureCheck({
    title: 'Publishable Package Boundaries',
    description:
      'packages 必须是职责清晰、可独立发布、通过 package.json exports 暴露能力的 npm 包。',
    verifies: [
      'package.json name/files/main/types/scripts/exports/README 是否满足发布规范。',
      '包之间的 @velaros/* import 是否由目标包 exports 暴露，并在依赖表中声明。',
      'publishable package 源码和 dist 不得反向依赖 Desktop 私有 IPC、renderer alias 或 Electron host 能力。',
      'core 与 agent-runtime 不得混入 Desktop IPC、app 私有资源、system/config/memory 等外部职责。',
      '根 package scripts 是否匹配完整脚本契约，并使用统一 check 子命令和 scripts/checks/index.mjs 入口。',
      'Electron 生产构建是否永久关闭 source map，避免发布包泄露源码映射。',
      '根依赖不得重新引入已经被项目策略禁用的外部入口。',
    ],
    run: checkPackageBoundaries,
  }),
  defineArchitectureCheck({
    title: 'Source Layer Boundaries',
    description: '源码层级、renderer 展示组件和 chat runtime 的职责边界必须保持单向、清晰。',
    verifies: [
      'main/renderer/shared/preload 的跨层 import 是否违反分层规则。',
      'renderer 是否仍通过规范入口导入 i18n、chat feature surface 和 core contracts。',
      'business/settings/component-library/chat 组件是否直接调用 window.api 或越过 facade。',
      'chat runtime 副作用是否留在对应 runtime effect/helper 文件中。',
      '源码 import 是否使用了项目明确禁用的外部库入口。',
    ],
    run: checkSourceBoundaries,
  }),
  defineArchitectureCheck({
    title: 'Code Style Guardrails',
    description:
      'JS/TS 代码必须保持统一表达，避免模型生成内联 null/undefined 转换和大段重复数据重组。',
    verifies: [
      '禁止用 ?? undefined 做内联缺省归一化。',
      '禁止用三元表达式在业务代码里把 null 与 undefined 来回转换。',
      '禁止在非 mapper/normalizer/contract 等边界文件里手写大段同源同名字段拷贝。',
      '禁止用 as any as T 做双重断言，动态边界优先收窄为 unknown。',
    ],
    run: checkCodeStyleGuardrails,
  }),
  defineArchitectureCheck({
    title: 'IPC Strong Bindings',
    description:
      'Desktop IPC 必须由 app-private contract 驱动，main/preload/channel 注册互相覆盖。',
    verifies: [
      'ipcMain.handle/on 是否只通过 typed IPC 基座或允许的 bootstrap 位置注册。',
      'src/main/<module>/Ipc.ts 是否是模块 IPC 注册入口，helper 逻辑是否留在 IpcHelpers.ts。',
      'IpcChannel、ipc-contracts、main producer 和 preload API 是否互相覆盖。',
      'main IPC Base/Registrar 是否从 @shared/ipc-contracts 派生 handler args/responses。',
      'preload API 是否用 PreloadApi 与 typed invoke/send/on helper 绑定 contract。',
    ],
    run: checkIpcStrongBindings,
  }),
  defineArchitectureCheck({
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
    run: checkRendererRegistries,
  }),
  defineArchitectureCheck({
    title: 'Model Provider Bindings',
    description:
      '模型 provider、adapter 和 validation 规则必须从 core manifest 派生，避免散落 provider 字符串。',
    verifies: [
      'core modelProviderManifest 是否绑定 adapterKind 和 validationKind。',
      'core chat provider presets 是否从 provider manifest 和 model catalog 默认值派生。',
      'model-runtime adapter registry 是否从 getModelProviderIdsByAdapterKind 装配 provider。',
      'main ModelService 是否按 validationKind 分支，而不是 switch raw provider literal。',
    ],
    run: checkModelProviderBindings,
  }),
  defineArchitectureCheck({
    title: 'Renderer I18n Parity',
    description: 'renderer 多语言消息必须保持 key 集合和插值参数一致。',
    verifies: [
      '所有 locale 文件是否导出 *Messages 对象。',
      '非基准 locale 是否缺少或多出消息 key。',
      '同一 key 在不同 locale 中的 {param} 插值参数是否一致。',
    ],
    run: checkRendererI18nParity,
  }),
  defineArchitectureCheck({
    title: 'Shared/Core Single Source',
    description: '通用核心实现以 @velaros/core 为源，src/shared 只保留兼容转发或 app 私有协议。',
    verifies: [
      'shared 兼容文件是否只 re-export 对应 @velaros/core public import。',
      '新增 src/shared 文件是否属于 app-only allowlist，避免通用实现继续沉积在 app shared。',
    ],
    run: checkSharedCoreSingleSource,
  }),
  defineArchitectureCheck({
    title: 'Renderer Styles',
    description: 'renderer 样式文件、Tailwind 禁用标记和设计 token 使用范围必须可追踪。',
    verifies: [
      'renderer styles 中是否存在重复 basename 导致 CSS module 归属不清。',
      '标记 @velaros-no-tailwind 的文件是否仍使用 @reference 或 @apply。',
      '--workbench-* token 是否只出现在 workbench 或组件库视觉域。',
      '所有 var(--ui-*) token 是否在 renderer index.css 或 ui-foundation design-tokens.css 中声明。',
    ],
    run: checkRendererStyles,
  }),
  defineArchitectureCheck({
    title: 'Docs Harness',
    description: 'docs 必须保持跨平台路径稳定、内部链接可解析，模块文档索引完整。',
    verifies: [
      'docs 路径是否全小写，避免大小写敏感文件系统差异。',
      'Markdown 内部链接是否能从当前文件解析到真实文件。',
      'docs/modules/readme.md 是否索引每一个模块文档。',
    ],
    run: checkDocs,
  }),
]

export { ARCHITECTURE_CHECKS }
