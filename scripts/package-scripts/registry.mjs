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

// `@velaros-ai/*` 平台包由 VelarOS-Platform 统一维护，Desktop 只消费云端正式版本。
const PACKAGE_ROLE_HINTS = {
  'velaros-desktop': 'Electron 桌面应用根包。日常开发、构建和通用检查优先走这里的根命令。',
  '@velaros/arch-guard-velaros': 'VelarOS 项目专属 arch-guard 插件。',
  '@velaros-ai/document-renderer': 'Desktop 自持的独立文档渲染命令能力包。',
  '@velaros/ipc': '桌面 IPC channel、类型契约和 renderer IPC surface。',
}

const ROOT_SCRIPT_METADATA = {
  'check:document-renderer': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '核验文档渲染协议、真实渲染、独立发布和模块边界。',
  },
  'check:module-ownership': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '核验 Desktop 自持包的模块所有权。',
  },
  'build:document-renderer': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '构建独立文档渲染包。',
  },
  'release:document-renderer': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '发布当前原生平台的文档渲染产品。',
  },
  'release:document-renderer:mac': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '在 macOS 签名、公证并发布文档渲染产品。',
  },
  'release:document-renderer:win': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '在 Windows 发布文档渲染产品。',
  },
  'release:document-renderer:linux': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary: '在 Linux 发布文档渲染产品。',
  },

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
  build: {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.release,
    summary: '先跑完整根门禁，再构建 Electron 应用。',
  },
  'build:incremental': {
    category: CATEGORY_LABELS.build,
    audience: AUDIENCE_LABELS.daily,
    summary:
      '一键检查本地 Platform、Desktop packages 和 Electron 应用；输入与现有产物都未变化时跳过对应构建。',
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
  'check:project-prompts': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary:
      '验证 Desktop 实际注入提示词、随包技能、只读角色与 provider 工具 schema 使用当前 Project 协议。',
  },
  'check:bundle-budget': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '验证生产 Electron 入口、renderer 启动依赖和总体积没有突破预算。',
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
    summary: '已禁用的 GitHub Actions 发布入口；调用时只返回迁移提示。',
  },
  'release:local-mac': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '在 Apple Silicon Mac 本机构建、公证、上传 darwin-arm64 staged 资产并签署 catalog。',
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
    summary: '把 resources/skills 内容打包成应用内技能市场分发产物。',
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
  'agent-lab': {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.ai,
    summary: '列出、规划或运行 Desktop 连续旅程与跨执行体评测矩阵。',
  },
  test: {
    category: CATEGORY_LABELS.test,
    audience: AUDIENCE_LABELS.daily,
    summary: '逐文件运行全部 maintained 回归，并按测试契约自动选择 Node 或 Bun。',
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
      'SessionStore 树形账本引擎存储级验证 harness：把 .velaros/data/ 真实会话转换成账本、往返逐字节对比，跑 append 幂等/branch/压缩边界/尾行恢复属性电池，输出通过率与形状缺口清单。',
  },
  hooks: {
    category: CATEGORY_LABELS.dev,
    audience: AUDIENCE_LABELS.rare,
    summary: '运行 Velar hooks CLI，用于本机对话、工作区成员和运行态调试。',
  },
  check: {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '运行 Desktop 独立仓库门禁：架构、脚本、migration、包边界和 typecheck。',
  },
  'release:1.0': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary:
      '运行 1.0 发布门禁：全仓类型、当前差异架构和 diff 空白检查（组件目录与 workspace preflight 分别由 UI / Kernel 仓自持）。',
  },
  'check:release-mods': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.release,
    summary: '校验正式版官方可选 Mod 发布清单完整且无未知身份。',
  },
  'check:scripts': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证 scripts 下所有 JS/MJS 脚本都有用途说明，且不接入原型扩展或全局对象。',
  },
  'check:script-contract': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证 package.json 的日常入口与完整根命令表一致，防止脚本契约复制后漂移。',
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
    summary: '验证数据库与 settings.json migration 的编号和命名。',
  },
  'check:settings-registry': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '构造级探针：校验设置页分区注册表（builtin 与 mod 同一机制）、mod ui.settings 声明物化、per-mod 配置分片与宽容解析。',
  },
  'check:external-agent': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '构造级探针：校验外部 agent 桥的宿主端口边界、每会话绑定复用、隐藏工具名合并与开机不绑端口。',
  },
  'check:tool-identities': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '构造级探针：校验历史工具占位、权限迁移 fail-closed、自定义 Agent 旧分类和 main bundle 的工具 identity clean break。',
  },
  'check:tool-budget': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '构造级探针：校验模型面工具描述的 1800 字符软预算（超预算须显式豁免）与 usageSkillId 指向的 companion skill 真实存在且可打包。',
  },
  'check:shell-contributions': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '构造级探针：校验壳 UI 三轴贡献注册表（Dock / 右侧按钮 / 右侧栏）、声明式意图路由、内置件自食狗粮等价与 mod 声明物化。',
  },
  'check:shell-renderers': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '构造级探针：校验壳 UI 渲染档（T1 卡片 DSL 词表映射与降级、结果字段绑定、T2 沙箱载荷越界拒载、T3 原生档信任级门与模块装载、mod 工具卡通道回落）。',
  },
  'check:shell-slots-broker': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '构造级探针：校验具名可替换槽位（封闭清单、单槽位单 owner、崩溃回落官方实现、禁运行时打补丁）与 invoke-capability broker 总线（fail-closed、默认 deny、逐次审计）。',
  },
  'check:sibling-sources': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证 Desktop 运行、开发和默认检查只消费已发布包，不读取相邻仓库源码。',
  },
  'check:agent-lab': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '机械验证 Agent Lab 的 Journey 目录、套件、执行体、夹具与真值判据契约。',
  },
  'check:renderer-agent': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '真实打包 Agent 浏览器入口，阻止 renderer 引入根运行时、run-context 或 Node 内建模块。',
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
      '棘轮：只在本文件内用却 export 的死导出清单比对基线，只准缩小（renderer + main 扫描面）。',
  },
  'check:dead-exports:update': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.rare,
    summary: '清理完死导出后收紧 dead-exports 基线。',
  },
  'check:normalize-keys': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '棘轮：normalize* 函数返回的对象必须穷举其声明返回类型的字段集，漏字段即红（豁免写 `// normalize-drop: <字段> -- <原因>`）。',
  },
  'check:normalize-keys:update': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.rare,
    summary: '补齐归一化器字段后收紧 normalize-keys 基线。',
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
  'check:integration:memory': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.packageMaintainer,
    summary:
      '显式指定 VelarOS-Platform checkout 后运行其记忆域自持的完整门禁；不属于 Desktop 默认检查。',
  },
  'check:typecheck-partitions': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证本地、PR 与 CI 分区选择及增量缓存契约，禁止整仓单 Program 类型检查。',
  },
  'check:chat-stream-recovery': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证聊天流的实际投影游标、磁盘恢复与确认回收生命周期。',
  },
  'check:task-persistence-receipts': {
    category: CATEGORY_LABELS.quality,
    audience: AUDIENCE_LABELS.ai,
    summary: '验证后台任务提交回执、失败保留日志、确认顺序与终态事务。',
  },
  'typecheck:node': {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '分区检查 Node、Electron main、preload、测试和开发工具类型。',
  },
  'typecheck:web': {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary: '分区检查 renderer 应用与 renderer 测试类型。',
  },
  'typecheck:all': {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.release,
    summary: '发布或 CI 顺序运行全部独立增量类型分区。',
  },
  typecheck: {
    category: CATEGORY_LABELS.typecheck,
    audience: AUDIENCE_LABELS.ai,
    summary:
      '本地检查当前改动分区；--base 检查 PR 差分；CI 无基线时检查全部分区，每区保留资源上限。',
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
  'copy:project-checks': {
    category: CATEGORY_LABELS.packaging,
    audience: AUDIENCE_LABELS.release,
    summary: '构建后把项目架构检查模块复制到 dist。',
  },
}

// 注：`@velaros-ai/project`、`@velaros-ai/ui` 已随拆仓迁出至 sibling 仓（同上），本仓不再枚举其
// package.json，原有的 override 条目已是死代码，随迁出一并删除。
const PACKAGE_SCRIPT_OVERRIDES = {
  '@velaros/arch-guard-velaros': {
    build: {
      category: CATEGORY_LABELS.build,
      audience: AUDIENCE_LABELS.release,
      summary: '编译 VelarOS arch-guard 插件，修正 ESM 扩展名并复制项目检查模块。',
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
