// 用途：集中登记 root 和 package scripts 的分类、受众和说明元数据。
const CATEGORY_LABELS = {
  dev: 'dev',
  quality: 'quality',
  architecture: 'architecture',
  componentLibrary: 'component-library',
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
  '@velaros/agent-runtime': '与宿主无关的 Agent 循环、提示词、Team、执行和工具运行时。',
  '@velaros/arch-guard-velaros': 'VelarOS 项目专属 arch-guard 插件和旧入口兼容桥。',
  '@velaros/browser-composition': '受控浏览器的 renderer-neutral 产品组合协议。',
  '@velaros/browser-core': 'host 无关的 CDP 浏览器自动化核心：页面 driver 契约、CDP driver/launcher、脚本构建器与 CdpBrowserRuntime 装配体。',
  '@velaros/browser-runtime': '基于 Electron 的浏览器自动化运行时基础能力。',
  '@velaros/browser-tools': '浏览器 Agent 工具集合。',
  '@velaros/cli': 'VelarOS 统一命令行门面，内置路由 workspace/system/browser/office/memory/agent。',
  '@velaros/core': '共享契约、错误、常量和运行时工具。',
  '@velaros/ipc': '桌面 IPC channel、类型契约和 renderer IPC surface。',
  '@velaros/kernel-protocol': 'kernel 契约单源包：协议版本/能力协商/契约租约/两层栈动词/会话树 entry 的 types + zod wire schema。',
  '@velaros/memory': '记忆、知识召回和上下文工具集合。',
  '@velaros/memory-adapter-kernel':
    'kernel↔memory 三端口胶水：turn-context 源、capture 桥、Dream 调度；宿主经 mount 一处接线。',
  '@velaros/model-runtime': '模型供应商适配器和运行时模型解析。',
  '@velaros/office-tools': '文档、表格、演示、LaTeX/PDF 和 PDF 编辑工具。',
  '@velaros/system-tools': '系统控制、项目发现、运行诊断、workspace root 和开发工作台工具。',
  '@velaros/ui': 'VelarOS UI — primitives + product shell, design tokens, `.velar-*` global CSS.',
  '@velaros/workbench': '独立 Workbench 产品 contracts、模型、控制器与产品 UI。',
  '@velaros/workspace': '面向 AI Agent 的事务安全 workspace kernel。',
}

const ROOT_SCRIPT_METADATA = {
  postinstall: {
    category: CATEGORY_LABELS.install,
    audience: AUDIENCE_LABELS.internal,
    summary: '安装依赖后重建 Electron native 依赖。',
  },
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
  'dev:bind-data-component': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '启动开发环境，并给组件根节点绑定 data-component 方便 DOM 排查。',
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
  'dev:startup-profile': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '采样 Electron 开发启动的 renderer 首屏、开屏动画和关键资源加载时序。',
  },
  'dev:sourcemap': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '启动开发环境，并开启 sourcemap 诊断。',
  },
  'dev:vite-main': {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '启动 Vite main 进程开发路径。',
  },
  build: {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary: '先跑完整根门禁，再构建 Electron 应用。',
  },
  release: {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '一键发布 Desktop 三平台和独立插件通道，并部署完整候选清单。',
  },
  'build:icon': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.rare,
    summary: '从源素材重新生成应用图标资源。',
  },
  'build:packages': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary:
      '从各 package 的 @velaros/* 依赖派生真实依赖图，拓扑排序后依序构建；加 --for <pkg> 只建某包的依赖闭包+自身。',
  },
  'package:mac': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建应用、生成图标，并打包 macOS 安装产物。',
  },
  'package:win': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建应用、生成图标，并打包 Windows 安装产物。',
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
  'package:bundle': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '把打包输出整理成发布分发 bundle。',
  },
  'release:mac': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '打包 macOS 应用并生成发布分发 bundle。',
  },
  'release:candidates': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '合并本机 staged 与远端产物，幂等上传完整私有 prerelease 候选和 Cloud 清单。',
  },
  'release:one-click': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '实现 release 入口：Desktop 三平台独立 staged，插件逐个跳过并走独立工作流。',
  },
  'plugins:archive': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '把已构建的资源插件 runtime 打包成插件市场分发产物。',
  },
  'plugins:build': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary: '独立构建全部或指定资源插件，不触发 Desktop 主程序构建。',
  },
  'plugins:prepare:whisper': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '构建 whisper.cpp CLI 并下载 small 模型，生成当前平台的 Whisper 资源插件目录。',
  },
  'skills:archive': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '把 skills-market 内容打包成应用内技能市场分发产物。',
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
  'context:replay': {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '汇总 context attention route-only replay JSONL，输出 token、保留率和 validator 指标。',
  },
  'context:benchmark': {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '运行 context attention benchmark manifest，校验 token、保留率、validator 和 case 期望。',
  },
  'analyze:tools': {
    category: CATEGORY_LABELS.maintenance,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '离线统计本机聊天存档里的工具调用、成功率和失败原因。',
  },
  'session-ledger-lab': {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.ai,
    summary:
      'SessionStore 树形账本引擎存储级验证 harness：把 .data/ 真实会话转换成账本、往返逐字节对比，跑 append 幂等/branch/压缩边界/尾行恢复属性电池，输出通过率与形状缺口清单。',
  },
  hooks: {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '运行 Velar hooks CLI，用于本机对话、工作区成员和运行态调试。',
  },
  'component-library:api': {
    category: CATEGORY_LABELS.componentLibrary,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '重新生成组件库公开 API 清单。',
  },
  'component-library:docs': {
    category: CATEGORY_LABELS.componentLibrary,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '检查组件库文档和 API 清单是否同步。',
  },
  'component-library:verify': {
    category: CATEGORY_LABELS.componentLibrary,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '重新生成组件 API，并验证组件库文档是否同步。',
  },
  check: {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '运行完整仓库门禁：组件库、架构、脚本、migration、schema、lint 和 typecheck。',
  },
  'release:1.0': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary:
      '运行 1.0 发布门禁：组件 API、工具 schema、全仓类型、当前差异架构和 diff 空白检查（workspace preflight 已随 kernel 簇拆至 velaros-kernel 仓）。',
  },
  'check:component-library': {
    category: CATEGORY_LABELS.componentLibrary,
    audience: AUDIENCE_LABELS.ai,
    summary: '只运行组件库验证门禁。',
  },
  'check:scripts': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证 scripts 下所有 JS/MJS 脚本都有用途说明，且不接入原型扩展或全局对象。',
  },
  'arch-guard:velaros-plugin-build': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.release,
    summary: '为打包或发布流程构建 VelarOS arch-guard 插件包。',
  },
  'check:architecture': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary: '使用固定版本的公共 arch-guard 引擎运行架构检查。',
  },
  'check:architecture:changed': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary: '只针对当前 git diff 和未跟踪文件运行架构检查。',
  },
  'check:architecture:fix': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary: 'AI 改完代码后优先运行：自动修复确定性的架构和代码样式问题。',
  },
  'check:architecture:changed:fix': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary: '只针对当前 git diff 和未跟踪文件运行架构检查，并尝试自动修复。',
  },
  'check:architecture:verify': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.ai,
    summary: '运行架构检查，并输出适合 CI/AI agent 的紧凑结果。',
  },
  'check:architecture:list': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '列出已注册的架构检查。',
  },
  'check:architecture:explain': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '解释架构检查的判定逻辑。',
  },
  'check:architecture:baseline': {
    category: CATEGORY_LABELS.architecture,
    audience: AUDIENCE_LABELS.rare,
    summary: '刷新架构检查 baseline 文件。',
  },
  'check:migrations': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证数据库 migration 编号和命名。',
  },
  'check:schemas': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证 Agent Lab 与运行时共用的 JSON schema 合同。',
  },
  lint: {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '运行全仓库 ESLint。',
  },
  'lint:fix': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '以自动修复模式运行 ESLint。',
  },
  'typecheck:node': {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '检查 Node、Electron main、preload 和 packages 代码类型。',
  },
  'typecheck:web': {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '检查 renderer 代码类型。',
  },
  typecheck: {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '同时运行 Node 和 renderer 类型检查。',
  },
  'rebuild:native': {
    category: CATEGORY_LABELS.install,
    audience: AUDIENCE_LABELS.rare,
    summary: '为 Electron 强制重建 better-sqlite3。',
  },
  'cleanup:tailwind': {
    category: CATEGORY_LABELS.maintenance,
    audience: AUDIENCE_LABELS.rare,
    summary: '停止异常增多的 Tailwind language-server 辅助进程。',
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
  'watch:tailwind': {
    category: CATEGORY_LABELS.maintenance,
    audience: AUDIENCE_LABELS.rare,
    summary: '监控 Tailwind 进程风暴。',
  },
  format: {
    category: CATEGORY_LABELS.maintenance,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '对全仓库运行 Prettier 写入格式化。',
  },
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
    summary: '为 dist 消费路径或打包流程编译该 package。',
  },
  'generate:schema-bundle': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.ai,
    summary: '从源码生成该 package 工具集合的 dist/schema-bundle.json 契约产物，供 check:schemas 消费。',
  },
  'generate:schema-snapshot': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.ai,
    summary: '从源码生成该 package 的 dist/schema-snapshot.json 协议快照产物，供 check:schemas 消费。',
  },
  typecheck: {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '只检查该 package 的 TypeScript 类型。',
  },
  prepack: {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '打包前构建该 package 及必要的本地依赖。',
  },
  test: {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '运行该 package 自己维护的测试。',
  },
  'test:eval': {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '运行该 package 的评估测试。',
  },
  preflight: {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '运行该 package 的 build、测试和评估检查。',
  },
  'pack:local': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.rare,
    summary: '创建本地 package tarball，用于手动安装验证。',
  },
  'copy:legacy': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建后把旧入口兼容文件复制到 dist。',
  },
}

const PACKAGE_SCRIPT_OVERRIDES = {
  '@velaros/workspace': {
    clean: {
      category: CATEGORY_LABELS.build,
      audience: AUDIENCE_LABELS.packageMaintainer,
      summary: '删除 dist、临时文件和本地 workspace tarball。',
    },
    build: {
      category: CATEGORY_LABELS.build,
      audience: AUDIENCE_LABELS.release,
      summary: '编译 workspace CLI/kernel package，并设置 CLI 可执行权限。',
    },
    test: {
      category: CATEGORY_LABELS.test,
      audience: AUDIENCE_LABELS.packageMaintainer,
      summary: '先构建 workspace package，再运行 Node 测试。',
    },
    'test:eval': {
      category: CATEGORY_LABELS.test,
      audience: AUDIENCE_LABELS.packageMaintainer,
      summary: '先构建 workspace package，再运行评估测试。',
    },
    preflight: {
      category: CATEGORY_LABELS.quality,
      audience: AUDIENCE_LABELS.release,
      summary: '运行 build、package 测试和评估测试，验证 workspace 发布就绪状态。',
    },
    'preflight:1.0': {
      category: CATEGORY_LABELS.quality,
      audience: AUDIENCE_LABELS.release,
      summary:
        '运行 workspace 1.0 发布门禁：包测试、eval、schema 契约预算、工具文件架构检查和 diff 空白检查。',
    },
  },
  '@velaros/ui': {
    dev: {
      category: CATEGORY_LABELS.componentLibrary,
      audience: AUDIENCE_LABELS.packageMaintainer,
      summary: '启动独立网页版组件库（不经 Electron 主应用）。',
    },
    build: {
      category: CATEGORY_LABELS.build,
      audience: AUDIENCE_LABELS.release,
      summary: '编译 VelarOS UI surfaces，并把发布用 CSS 复制到 dist。',
    },
  },
  '@velaros/arch-guard-velaros': {
    build: {
      category: CATEGORY_LABELS.build,
      audience: AUDIENCE_LABELS.release,
      summary: '编译 VelarOS arch-guard 插件，修正 ESM 扩展名并复制旧入口兼容文件。',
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

export { AUDIENCE_LABELS, CATEGORY_LABELS, getPackageRole, getScriptMetadata }
