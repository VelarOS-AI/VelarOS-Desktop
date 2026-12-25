// 用途：集中登记 root 和 package scripts 的分类、受众和说明元数据。
const CATEGORY_LABELS = {
  dev: 'dev',
  quality: 'quality',
  architecture: 'architecture',
  typecheck: 'typecheck',
  test: 'test',
  build: 'build',
  packaging: 'packaging',
  maintenance: 'maintenance',
  install: 'install',
  docs: 'docs',
}

const AUDIENCE_LABELS = {
  daily: 'daily',
  ai: 'ai',
  release: 'release',
  packageMaintainer: 'package-maintainer',
  internal: 'internal',
  rare: 'rare',
}

const PACKAGE_ROLE_HINTS = {
  'velaros-desktop': 'Electron 桌面应用根包。日常开发、构建和通用检查优先走这里的根命令。',
  '@velaros/arch-guard-velaros': 'Desktop 专属的架构检查插件。',
  '@velaros/ipc': '桌面 IPC channel、类型契约和 renderer IPC surface。',
}

const ROOT_SCRIPT_METADATA = {
  prepare: {
    category: CATEGORY_LABELS.install,
    audience: AUDIENCE_LABELS.internal,
    summary: '安装 Husky git hooks。',
  },
  dev: {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.daily,
    summary: '启动常规 Electron 开发环境。',
  },
  'dev:auto': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.daily,
    summary: '启动开发环境，并开启 main 进程自动重启。',
  },
  'dev:main-build': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '只通过快速开发启动器构建 Electron main 进程。',
  },
  'dev:smoke': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '运行 Electron 开发环境冒烟检查。',
  },
  'dev:sourcemap': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '启动开发环境，并开启 sourcemap 诊断。',
  },
  build: {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary: '构建 Electron 应用，验证入口并报告体积。完整审计单独运行 check。',
  },
  'build:incremental': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.daily,
    summary:
      '一键增量构建：先让已链接的 Platform 自己增量构建，再构建 Electron 应用；输入与产物都没变就跳过。',
  },
  release: {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary:
      '在 Apple Silicon Mac 本机构建、公证、上传 darwin-arm64 staged 资产并签署 catalog（--channel stable|canary）。',
  },
  'build:computer-use': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary: '打包 Desktop 自包含桌面控制运行时。',
  },
  'build:plugins': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary: '生成官方插件的平台订阅清单和自包含归档。',
  },
  'build:icon': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.rare,
    summary: '从源素材重新生成应用图标资源。',
  },
  'check:bundle-budget': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '核对生产入口和启动文件，报告主进程、首屏、渲染脚本与样式大小。',
  },
  'package:mac': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建应用、生成图标，并打包 macOS 安装产物。',
  },
  'package:win': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建应用、生成图标，并打包可选择安装目录的 Windows Setup 安装程序。',
  },
  'package:linux': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建应用、生成图标，并打包 Linux 安装产物。',
  },
  'package:dir': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.rare,
    summary: '只生成 electron-builder 目录产物，不创建平台安装包。',
  },
  'release:candidates': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '合并本机 staged 与远端产物，幂等上传完整私有 prerelease 候选和 Cloud 清单。',
  },
  'scripts:help': {
    category: CATEGORY_LABELS.docs,
    audience: AUDIENCE_LABELS.daily,
    summary: '查看 root 和 package scripts 的用途、分类、受众和执行命令。',
  },
  'scripts:run': {
    category: CATEGORY_LABELS.docs,
    audience: AUDIENCE_LABELS.rare,
    summary: '运行 scripts/package-scripts/full-root-scripts.mjs 中登记的完整 root 命令。',
  },
  test: {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.daily,
    summary: '五分钟内逐文件隔离运行全部 Desktop 回归，最多四路；--native 单独验证原生安装包。',
  },
  hooks: {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '运行 Velar hooks CLI，用于本机对话、工作区成员和运行态调试。',
  },
  'check:fast': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '执行四仓统一的快速检查入口，Desktop 覆盖源码架构、格式和类型检查。',
  },
  check: {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '四分钟共享预算内完成架构、静态门、lint、格式、顺序类型检查和一次全部回归。',
  },
  'check:release': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '打包前检查固定依赖快照、快照回归与 diff；全量类型和架构审计单独运行 check。',
  },
  'check:main-runtime-boundary': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '主进程分层：每个文件归入 bootstrap / adapters / application / domain / infrastructure，IPC 只在单一入口注册，层间依赖按约定方向。',
  },
  'check:scripts': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '验证 scripts 下所有 JS/MJS 脚本都有用途说明，且不改写内建原型、不经 globalThis 取全局对象。',
  },
  'check:script-contract': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '验证 package.json 的日常入口与完整根命令表一致，每条根命令与 package 脚本都登记了说明。',
  },
  'check:architecture': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary: '由共享引擎加载并运行 Desktop 架构规则。',
  },
  'check:architecture:fix': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary: 'AI 改完代码后优先运行：自动修复确定性的架构和代码样式问题。',
  },
  'check:sibling-sources': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证 Desktop 运行、开发和默认检查只消费已发布包，不读取相邻仓库源码。',
  },
  'check:renderer-agent': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '渲染侧不导入 @velaros-ai/agent，产品聊天协议只走 @velaros/ipc/protocol，并真实打包该入口确认不带 Node 运行时。',
  },
  'check:renderer-model': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '真实打包 Model 浏览器入口，阻止 renderer 引入 Node 专属子路径或内建模块。',
  },
  'check:dead-exports': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '零容忍：只在本文件内用却 export 的类型、常量、函数一律报错（扫描 renderer、main、shared、IPC 契约、arch-guard 工具包与 scripts；逃生门 `// check:dead-export-ok <原因>`）。',
  },
  'check:unreachable-sources': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '零容忍：src 与 IPC 契约里从主进程、预加载、渲染进程入口都走不到的源文件一律报错（没人导入的桶文件、废弃组件与样式）。',
  },
  'check:i18n-unused': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '渲染层文案表里没有静态引用的 key 一律报错（动态前缀按脚本里的保留表放行）；cleanup:i18n:write 删掉它们。',
  },
  'check:css-modules': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '零容忍：CSS Module 里没有组件用到的类（死样式）、组件引用了却没有定义的类（拿到 undefined）、样式引用了却没在本文件定义的动画（静悄悄不播）一律报错。',
  },
  'check:dead-exports:fix': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.rare,
    summary: '自动去掉死导出门禁证明多余的命名 export。',
  },
  'check:normalize-keys': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '零容忍：normalize* 函数返回的对象必须穷举其声明返回类型的字段集，漏字段即红（豁免写 `// normalize-drop: <字段> -- <原因>`）。',
  },
  'check:ipc-surface': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '零容忍：每条 IPC 通道在主进程与渲染侧都要有人用（只出现在契约、schema、名单里不算），渲染端门面的每个方法都要有调用方。',
  },
  'check:ipc-risk': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '安全边界门：每条 renderer request 通道必须显式分级（高危名单或带理由的低危登记表），高危通道必须有 zod 参数 schema。',
  },
  'check:ipc-risk:update': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.rare,
    summary: '裁决完低危通道或删掉通道后收紧 IPC 低危登记表。',
  },
  'check:silent-catch': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '棘轮：静默吞错逃生口（silent-catch-ok 注释 / .catch(() => 空值) / 空 catch 块）逐文件冻结，只准降不准升。',
  },
  'check:silent-catch:update': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.rare,
    summary: '清理完静默吞错后收紧逃生口基线。',
  },
  'check:main-user-copy': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '棘轮：主进程 AppError 里的中文硬编码文案逐文件冻结，只准降不准升；新的用户可见错误走 userFacingError 与 i18n 键。',
  },
  'check:main-user-copy:update': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.rare,
    summary: '把中文文案改成 i18n 键之后收紧主进程文案基线。',
  },
  lint: {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.daily,
    summary: '用 Biome 检查源码与测试。',
  },
  'lint:fix': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.daily,
    summary: '运行 Biome lint 并应用安全修复。',
  },
  'check:format': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '按 biome.json 核对代码格式。',
  },
  'check:typecheck-partitions': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '验证类型检查分区与各自的增量缓存、根 tsconfig 的 references 与源码别名，禁止整仓单 Program 类型检查。',
  },
  'check:chat-stream-recovery': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证聊天流的实际投影游标、磁盘恢复与确认回收生命周期。',
  },
  'typecheck:node': {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '只检查主进程、预加载、共享代码与它们的测试。',
  },
  'typecheck:web': {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '只检查渲染进程与它的测试。',
  },
  typecheck: {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '顺序检查全部四个类型分区（主进程、渲染进程与各自的测试），每区保留资源上限。',
  },
  'cleanup:i18n': {
    category: CATEGORY_LABELS.maintenance,
    audience: AUDIENCE_LABELS.rare,
    summary: '报告未使用的 i18n key。',
  },
  'cleanup:i18n:write': {
    category: CATEGORY_LABELS.maintenance,
    audience: AUDIENCE_LABELS.rare,
    summary: '删除未使用的 i18n key。',
  },
  format: {
    category: CATEGORY_LABELS.maintenance,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '对全仓库运行 Biome 格式化。',
  },
}

for (const target of ['mac', 'win', 'linux', 'dir']) {
  if (target !== 'dir') {
    ROOT_SCRIPT_METADATA[`package:${target}:both`] = {
      ...ROOT_SCRIPT_METADATA[`package:${target}`],
      summary: '构建 Lite 和 Pro 完整介质，默认配对同一个核心更新。',
    }
  }
  for (const profile of ['lite', 'pro', 'core']) {
    ROOT_SCRIPT_METADATA[`package:${target}:${profile}`] = {
      ...ROOT_SCRIPT_METADATA[`package:${target}`],
      summary:
        profile === 'core'
          ? '构建可复用已准备 Node/npm 的独立核心更新。'
          : `构建 ${profile} 首装介质，运行本机签名和安装门禁。`,
    }
  }
}

const COMMON_PACKAGE_SCRIPT_METADATA = {
  clean: {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '删除该 package 的生成产物。',
  },
  build: {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary: '把该 package 编译到 dist。',
  },
  typecheck: {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '只检查该 package 的 TypeScript 类型。',
  },
  'copy:project-checks': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建后把项目架构检查模块复制到 dist。',
  },
}

const PACKAGE_SCRIPT_OVERRIDES = {
  '@velaros/arch-guard-velaros': {
    build: {
      category: CATEGORY_LABELS.build,
      audience: AUDIENCE_LABELS.release,
      summary: '编译 Desktop 架构插件，修正 ESM 扩展名并复制项目检查模块。',
    },
  },
}

function getPackageRole(packageName) {
  return PACKAGE_ROLE_HINTS[packageName] ?? ''
}

function getScriptMetadata(packageName, scriptName) {
  if (packageName === 'velaros-desktop') {
    return {
      ...ROOT_SCRIPT_METADATA[scriptName],
      source: ROOT_SCRIPT_METADATA[scriptName] ? 'root' : 'missing',
    }
  }

  const packageOverride = PACKAGE_SCRIPT_OVERRIDES[packageName]?.[scriptName]
  if (packageOverride) {
    return {
      ...packageOverride,
      source: 'package-override',
    }
  }

  const commonMetadata = COMMON_PACKAGE_SCRIPT_METADATA[scriptName]
  if (commonMetadata) {
    return {
      ...commonMetadata,
      source: 'common',
    }
  }

  return {
    category: 'unknown',
    audience: 'unknown',
    summary: '该脚本还没有登记中文说明。',
    source: 'missing',
  }
}

/** 登记过说明的全部根命令名：门禁拿它反查「说明还在、命令已删」。 */
function listDescribedRootScriptNames() {
  return Object.keys(ROOT_SCRIPT_METADATA)
}

export { getPackageRole, getScriptMetadata, listDescribedRootScriptNames }
