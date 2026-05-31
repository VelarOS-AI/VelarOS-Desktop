import { basename } from 'node:path'

import { GROUP_LABELS } from './test-catalog.overrides.mjs'
import { classifyTestFile, parseTestMetaBlock } from './test-file-classify.mjs'

const WORD_ZH = {
  Boundary: '边界锁',
  Service: '服务',
  Helper: '辅助逻辑',
  Registry: '注册表',
  Coordinator: '协调器',
  Provider: '提供者',
  Store: '存储',
  Manager: '管理器',
  Guard: '守卫',
  Policy: '策略',
  Scheduler: '调度器',
  Broker: '代理',
  Builder: '构建器',
  Router: '路由器',
  Classifier: '分类器',
  Adapter: '适配器',
  Repository: '仓库',
  Catalog: '目录',
  Driver: '驱动',
  Tracker: '跟踪器',
  Resolver: '解析器',
  Extractor: '提取器',
  Middleware: '中间件',
  Transport: '传输层',
  Runtime: '运行时',
  Config: '配置',
  Payload: '载荷',
  Profile: '配置档',
  Executor: '执行器',
  Monitor: '监控',
  Waiter: '等待器',
  Queue: '队列',
  Parser: '解析器',
  Validation: '校验',
  Overlay: '覆盖层',
  Excludes: '排除规则',
  Collection: '集合',
  Tools: '工具',
  Tool: '工具',
  Model: '模型',
  State: '状态',
  Events: '事件',
  Event: '事件',
  Bus: '总线',
  Plugin: '插件',
  Plugins: '插件',
  Renderer: '渲染',
  Editor: '编辑器',
  Panel: '面板',
  Tree: '树',
  File: '文件',
  Session: '会话',
  Message: '消息',
  Messages: '消息',
  Chat: '聊天',
  Stream: '流式',
  Streaming: '流式',
  Markdown: '富文本',
  Memory: '记忆',
  Knowledge: '知识',
  Workspace: '工作区',
  Workbench: '工作台',
  Browser: '浏览器',
  Agent: '智能体',
  Team: '团队',
  Solo: '单人',
  Execution: '执行',
  Orchestrator: '编排器',
  Phase: '阶段',
  Replay: '回放',
  Audit: '审计',
  Reminder: '提醒',
  Reminders: '提醒',
  Skill: '技能',
  Skills: '技能',
  Prompt: '提示词',
  Prompts: '提示词',
  Project: '项目',
  Rules: '规则',
  Segment: '片段',
  Context: '上下文',
  Turn: '轮次',
  Plan: '计划',
  Intent: '意图',
  Auto: '自动',
  Verification: '验证',
  History: '历史',
  Surface: '界面',
  Run: '运行',
  Coding: '编码',
  Widget: '组件',
  Rich: '富',
  Output: '输出',
  Git: '版本库',
  Path: '路径',
  Paths: '路径',
  Root: '根',
  Roots: '根',
  Search: '搜索',
  Storage: '存储',
  System: '系统',
  Solo: '单人',
  Write: '写入',
  Lease: '租约',
  Worker: '工作者',
  Routing: '路由',
  Scheduler: '调度',
  Curation: '整理',
  Embedding: '嵌入',
  Mutation: '变更',
  Query: '查询',
  Maintenance: '维护',
  Record: '记录',
  Source: '来源',
  Self: '自',
  Iteration: '迭代',
  Task: '任务',
  Gateway: '网关',
  Probe: '探测',
  Domain: '领域',
  App: '应用',
  Server: '服务',
  Runner: '运行器',
  Batch: '批量',
  Read: '读取',
  Commit: '提交',
  Edit: '编辑',
  Schema: '模式',
  Parity: '一致性',
  Package: '包',
  Version: '版本',
  Builtin: '内置',
  Js: '脚本',
  Ts: '类型脚本',
  Navigation: '导航',
  Office: '办公',
  Wait: '等待',
  Observation: '观测',
  Bounds: '边界',
  Input: '输入',
  Access: '访问',
  Command: '命令',
  Localization: '本地化',
  Collections: '集合',
  Page: '页面',
  Registry: '注册表',
  Component: '组件',
  Library: '库',
  Dev: '开发',
  Console: '控制台',
  Changes: '变更',
  Indent: '缩进',
  Guides: '参考线',
  Keyboard: '键盘',
  Shortcuts: '快捷键',
  Language: '语言',
  Preferences: '偏好',
  Suggestions: '建议',
  Handoff: '交接',
  Draft: '草稿',
  Rewind: '回退',
  Progress: '进度',
  Await: '等待',
  Text: '文本',
  Tool: '工具',
  Thread: '线程',
  Pending: '挂起',
  Persistence: '持久化',
  Settings: '设置',
  View: '视图',
  Manual: '手动',
  Test: '测试',
  Cost: '成本',
  Estimate: '估算',
  Bubble: '气泡',
  Render: '渲染',
  Trace: '追踪',
  Status: '状态',
  Action: '操作',
  Items: '项',
  Infer: '推断',
  Leading: '前缀',
  Kind: '类型',
  Block: '块',
  Presentation: '展示',
  Format: '格式',
  Number: '数字',
  Mode: '模式',
  User: '用户',
  Card: '卡片',
  Visibility: '可见性',
  Route: '路由',
  Partition: '分区',
  Address: '地址',
  Activity: '活动',
  Summary: '摘要',
  Grouping: '分组',
  Call: '调用',
  Flush: '刷新',
  Plugins: '插件',
  Options: '选项',
  File: '文件',
  Type: '类型',
  Apply: '应用',
  Fixes: '修复',
  Fix: '修复',
  Context: '上下文',
  Semantic: '语义',
  Guard: '守卫',
  Helpers: '辅助',
  Internal: '内部',
  Invariant: '不变量',
  Assertions: '断言',
  Nullish: '空值',
  Churn: '抖动',
  Optional: '可选',
  When: '当',
  Fallback: '回退',
  Prototype: '原型',
  Extensions: '扩展',
  Raw: '原始',
  Trivial: '琐碎',
  Function: '函数',
  Wrapper: '包装',
  Double: '双重',
  As: '作为',
  Any: '任意',
  Boolean: '布尔',
  Literal: '字面量',
  Guards: '守卫',
  Json: '数据',
  Stringify: '序列化',
  Pretty: '格式化',
  Chinese: '中文',
  Comment: '注释',
  Code: '代码',
  Style: '风格',
  Severity: '严重级别',
  Canonical: '规范',
  Unknown: '未知',
  JsonRecord: '数据记录',
  Record: '记录',
  ToolContract: '工具契约',
  Extraction: '提取',
  FileBoundaries: '文件边界',
  Error: '错误',
  Message: '消息',
  Eslint: 'ESLint',
  Quality: '质量',
  Release: '发布',
  Gate: '门禁',
  Catalog: '目录',
  Integrity: '完整性',
  Smoke: '冒烟',
  Eval: '评估',
  Mock: '模拟',
  Ripgrep: '文本搜索',
  Typescript: '类型脚本',
  Production: '生产',
  Bin: '可执行入口',
  Cli: '命令行',
  Velar: '维拉',
  Os: '系统',
  Desktop: '桌面',
  Electron: '桌面壳',
  Infrastructure: '基础设施',
  Intelligence: '智能',
  Symbol: '符号',
  Concurrency: '并发',
  Bootstrap: '启动',
  Bundle: '打包',
  Require: '加载',
  Csp: '内容安全策略',
  Active: '活跃',
  Retrieval: '检索',
  Graph: '图谱',
  Binary: '二进制',
  Integration: '集成',
  Default: '默认',
  Signals: '信号',
  Utils: '工具',
  Metadata: '元数据',
  Contract: '契约',
  Template: '模板',
  Definition: '定义',
  Export: '导出',
  Bundle: '捆绑',
  Containment: '路径包容',
  OptionalWhen: '可选条件',
  ModelCatalog: '模型目录',
  chat: '聊天',
  Composer: '编辑器',
  git: '版本库',
  Parser: '解析器',
  model: '模型',
  History: '历史',
  Validation: '校验',
  Exclude: '排除',
  Reindex: '重建索引',
  Auto: '自动',
  Policy: '策略',
  Signals: '信号',
  Coordinator: '协调器',
  Path: '路径',
  Utils: '工具',
  metadata: '元数据',
  contract: '契约',
  template: '模板',
  constants: '常量',
  extensions: '扩展',
  assert: '断言',
  error: '错误',
}

/** 文件名后缀优先匹配（长后缀在前） */
const NAME_SUFFIXES = [
  'Boundary',
  'Coordinator',
  'Scheduler',
  'Repository',
  'Middleware',
  'Classifier',
  'Extractor',
  'Transport',
  'Validator',
  'Provider',
  'Executor',
  'Manager',
  'Registry',
  'Resolver',
  'Tracker',
  'Adapter',
  'Builder',
  'Broker',
  'Router',
  'Driver',
  'Helper',
  'Service',
  'Store',
  'Guard',
  'Policy',
  'Config',
  'Monitor',
  'Waiter',
  'Queue',
  'Parser',
  'Catalog',
  'Runtime',
  'Profile',
  'Payload',
]

const PACKAGE_FILE_META = {
  'packages/browser-tools/test/cli.test.mjs': {
    title: '浏览器工具包命令行',
    summary: '发布契约：构建后验证命令行入口、帮助输出与基础参数。',
  },
  'packages/cli/test/cli.test.mjs': {
    title: '桌面命令行工具',
    summary: '发布契约：构建后验证命令行分发产物与帮助信息。',
  },
  'packages/memory-knowledge/test/cli.test.mjs': {
    title: '记忆知识包命令行',
    summary: '发布契约：构建后验证记忆知识包命令行与退出码。',
  },
  'packages/office-tools/test/cli.test.mjs': {
    title: '办公工具包命令行',
    summary: '发布契约：构建后验证办公工具包命令行与退出码。',
  },
  'packages/system-tools/test/cli.test.mjs': {
    title: '系统工具包命令行',
    summary: '发布契约：构建后验证系统工具包命令行与退出码。',
  },
  'packages/workspace/test/cli-bin.test.mjs': {
    title: '工作区可执行入口',
    summary: '发布契约：验证工作区命令行可执行、帮助与版本信息。',
  },
  'packages/workspace/test/cli-runner.test.mjs': {
    title: '工作区命令行调度',
    summary: '发布契约：验证子命令调度与运行器集成路径。',
  },
  'packages/workspace/test/production.test.mjs': {
    title: '工作区生产编辑路径',
    summary: '发布契约：验证内置脚本解析、树解析与生产环境编辑桥接。',
  },
  'packages/workspace/test/release-gate.test.mjs': {
    title: '工作区发布门禁',
    summary: '发布契约：验证工作区包发布门禁与构建产物约束。',
  },
  'packages/workspace/test/ripgrep.test.mjs': {
    title: '工作区文本搜索',
    summary: '发布契约：验证高速文本搜索提供者集成与结果格式。',
  },
  'packages/workspace/test/typescript-plugin.test.mjs': {
    title: '工作区类型脚本插件',
    summary: '发布契约：验证符号解析、替换与导入编辑行为。',
  },
  'packages/workspace/test/workspace.test.mjs': {
    title: '工作区核心接口',
    summary: '发布契约：验证读写、搜索、编辑、校验、回滚全链路与智能体工具集成。',
  },
}

const EVAL_FILE_META = {
  'tests/eval/mock/smoke.eval.test.ts': {
    title: '智能体评估冒烟（回放）',
    summary: '评估框架：确定性回放、付费闸门、预算控制与基础设施错误分类；零成本合并请求阻塞。',
  },
}

const QUALITY_FILE_META = {
  'src/test/quality/EslintConfig.test.ts': {
    title: '语法检查配置契约',
    summary: '质量元测试：语法检查不得自动删除类型非空断言等关键语法。',
  },
  'src/test/quality/QualityConfigIntegrity.test.ts': {
    title: '质量配置完整性',
    summary: '质量元测试：质量配置文件引用的文档与测试路径必须真实存在。',
  },
  'src/test/quality/TestCatalogIntegrity.test.ts': {
    title: '测试目录完整性',
    summary: '质量元测试：测试目录扫描结果与全部测试文件及运行器元数据一致。',
  },
  'src/test/packageScripts/releaseGate.test.mjs': {
    title: '发布门禁脚本注册',
    summary: '根脚本元测试：发布门禁在脚本注册表中的登记契约。',
  },
}

const ARCH_GUARD_META = {
  'src/test/archGuard/AppErrorMessage.test.ts': {
    title: '应用错误文案规则',
    summary: '架构护栏：应用层错误信息的格式与文案规范。',
  },
  'src/test/archGuard/ApplyFixes.test.ts': {
    title: '批量自动修复',
    summary: '架构护栏：门禁自动修复批处理与上下文应用逻辑。',
  },
  'src/test/archGuard/BooleanLiteralGuards.test.ts': {
    title: '布尔字面量守卫',
    summary: '架构护栏：布尔字面量类型守卫的写法与检测。',
  },
  'src/test/archGuard/CanonicalUnknownJsonRecord.test.ts': {
    title: '未知数据记录规范',
    summary: '架构护栏：禁止业务层克隆未知数据解析工具，须走核心模块。',
  },
  'src/test/archGuard/ChineseCommentPolicy.test.ts': {
    title: '中文注释策略',
    summary: '架构护栏：中文注释使用范围与格式策略。',
  },
  'src/test/archGuard/CodeStyleSeverityPolicy.test.ts': {
    title: '代码风格严重级别',
    summary: '架构护栏：各代码风格规则的严重级别配置。',
  },
  'src/test/archGuard/DoubleAsAnyPolicy.test.ts': {
    title: '双重任意类型策略',
    summary: '架构护栏：禁止滥用双重任意类型转换。',
  },
  'src/test/archGuard/FixContext.test.ts': {
    title: '修复上下文',
    summary: '架构护栏：自动修复时的文件上下文与范围计算。',
  },
  'src/test/archGuard/InternalInvariantAssertions.test.ts': {
    title: '内部不变量断言',
    summary: '架构护栏：内部不变量断言的允许写法与检测。',
  },
  'src/test/archGuard/JsonStringifyPretty.test.ts': {
    title: '数据格式化序列化',
    summary: '架构护栏：统一数据美化序列化的使用方式。',
  },
  'src/test/archGuard/NullishChurn.test.ts': {
    title: '空值合并抖动',
    summary: '架构护栏：减少多余空值合并与默认值抖动写法。',
  },
  'src/test/archGuard/OptionalWhenFallback.test.ts': {
    title: '可选条件回退',
    summary: '架构护栏：可选条件辅助函数与回退逻辑规范。',
  },
  'src/test/archGuard/PrototypeExtensionsPolicy.test.ts': {
    title: '原型扩展策略',
    summary: '架构护栏：全局原型扩展的装载与使用策略。',
  },
  'src/test/archGuard/RawRuntimeTypeGuards.test.ts': {
    title: '运行时类型守卫',
    summary: '架构护栏：原始运行时类型守卫的集中定义与引用。',
  },
  'src/test/archGuard/SemanticGuardHelpers.test.ts': {
    title: '语义守卫辅助',
    summary: '架构护栏：语义分析类守卫的共享辅助逻辑。',
  },
  'src/test/archGuard/ToolContractExtraction.test.ts': {
    title: '工具契约提取',
    summary: '架构护栏：从源码提取工具契约与模式定义的规则。',
  },
  'src/test/archGuard/ToolFileBoundaries.test.ts': {
    title: '工具文件边界',
    summary: '架构护栏：工具实现文件的层级与依赖边界。',
  },
  'src/test/archGuard/TrivialFunctionWrapperPolicy.test.ts': {
    title: '琐碎函数包装策略',
    summary: '架构护栏：禁止无意义的单行函数包装。',
  },
}

const KIND_TITLE_SUFFIX = {
  utils: '工具函数',
  model: '视图模型',
  pure: '纯逻辑模型',
  integration: '集成测试',
  boundary: '边界锁',
}

function rawStem(fileName) {
  return fileName
    .replace(/\.eval\.test\.ts$/, '')
    .replace(/\.(utils|model|pure|integration)\.test\.(ts|mjs)$/, '')
    .replace(/\.test\.(ts|mjs)$/, '')
}

function splitTokens(raw) {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_]+/)
    .filter(Boolean)
}

function translateRaw(raw) {
  if (!raw) return ''

  for (const suffix of NAME_SUFFIXES) {
    if (raw.endsWith(suffix) && raw.length > suffix.length) {
      const base = raw.slice(0, -suffix.length)
      const baseZh = translateRaw(base)
      const suffixZh = WORD_ZH[suffix]
      if (suffixZh) return `${baseZh}${suffixZh}`
    }
  }

  const tokens = splitTokens(raw)
  const parts = tokens.map((token) => WORD_ZH[token] ?? WORD_ZH[token.toLowerCase()] ?? null)
  const joined = parts.filter(Boolean).join('')

  if (joined.length >= 2) return joined
  if (tokens.length === 1 && WORD_ZH[tokens[0]]) return WORD_ZH[tokens[0]]

  return ''
}

function inferFileKind(relativePath, fileName) {
  if (fileName.includes('.utils.test.')) return 'utils'
  if (fileName.includes('.model.test.')) return 'model'
  if (fileName.includes('.pure.test.')) return 'pure'
  if (fileName.includes('.integration.test.')) return 'integration'
  if (fileName.includes('Boundary.test.')) return 'boundary'
  if (relativePath.includes('/archGuard/')) return 'arch-guard'
  if (relativePath.startsWith('packages/')) return 'package'
  if (relativePath.startsWith('tests/eval/')) return 'eval'
  return 'default'
}

function groupShortLabel(group) {
  const label = GROUP_LABELS[group] ?? group
  const segment = label.split('·').pop()?.trim() ?? label
  return segment.replace(/（.*?）/g, '').trim()
}

function buildTitle(relativePath, fileName) {
  const curated =
    ARCH_GUARD_META[relativePath] ??
    PACKAGE_FILE_META[relativePath] ??
    EVAL_FILE_META[relativePath] ??
    QUALITY_FILE_META[relativePath]
  if (curated?.title) return curated.title

  const raw = rawStem(fileName)
  const kind = inferFileKind(relativePath, fileName)
  const subject = translateRaw(raw)

  if (kind === 'utils' || kind === 'model' || kind === 'pure') {
    return subject ? `${subject}${KIND_TITLE_SUFFIX[kind]}` : KIND_TITLE_SUFFIX[kind]
  }
  if (kind === 'integration') return subject ? `${subject}集成测试` : '集成测试'
  if (kind === 'boundary') return subject ? `${subject}边界锁` : '边界锁'

  return subject || `${groupShortLabel(classifyTestFile(relativePath).group)}模块`
}

function buildSummary(relativePath, _content, classification) {
  const curated =
    ARCH_GUARD_META[relativePath] ??
    PACKAGE_FILE_META[relativePath] ??
    EVAL_FILE_META[relativePath] ??
    QUALITY_FILE_META[relativePath]
  if (curated?.summary) return curated.summary

  const groupLabel = GROUP_LABELS[classification.group] ?? classification.group
  const shortLabel = groupShortLabel(classification.group)
  const fileName = basename(relativePath)
  const raw = rawStem(fileName)
  const subject = translateRaw(raw)
  const kind = inferFileKind(relativePath, fileName)
  const focus = subject || '本模块'

  if (kind === 'arch-guard') {
    return `架构护栏：${focus}相关规则的违规检测与自动修复。`
  }
  if (kind === 'package') {
    return `${groupLabel}发布契约：构建后验证分发产物行为。`
  }
  if (kind === 'boundary') {
    return `${groupLabel}边界锁：约束${focus}的跨层依赖与违规用法。`
  }
  if (kind === 'utils') {
    return `${groupLabel}工具函数：${focus}的纯函数逻辑、输入输出与边界条件。`
  }
  if (kind === 'model' || kind === 'pure') {
    return `${groupLabel}视图模型：${focus}的界面状态推导与纯逻辑分支。`
  }
  if (kind === 'integration') {
    return `${groupLabel}集成测试：${focus}跨模块协作与端到端路径。`
  }
  if (relativePath.includes('/hooks/')) {
    return `${groupLabel}钩子：${focus}的状态流转、副作用与生命周期。`
  }
  if (relativePath.includes('/collections/')) {
    return `${groupLabel}工具集合：${focus}的模式定义、执行与返回格式。`
  }
  if (relativePath.includes('/prompts/')) {
    return `${groupLabel}提示词：${focus}的组装、片段与注入规则。`
  }
  if (relativePath.includes('/skills/')) {
    return `${groupLabel}技能：${focus}的加载、配置与提供方式。`
  }
  if (relativePath.includes('/orchestrator/')) {
    return `${groupLabel}编排：${focus}的阶段驱动、回放与审计。`
  }
  if (relativePath.includes('/infrastructure/browser/')) {
    return `${groupLabel}浏览器基础设施：${focus}的会话、页面与自动化行为。`
  }
  if (relativePath.includes('/codeIntelligence/')) {
    return `${groupLabel}代码智能：${focus}的符号、图谱与并发解析。`
  }
  if (relativePath.includes('/storage/')) {
    return `${groupLabel}持久化：${focus}的读写、路径与存储契约。`
  }
  if (relativePath.includes('/shared/tool-contract/')) {
    return `${groupLabel}工具契约：${focus}的定义、导出与模式捆绑。`
  }

  return `${groupLabel}：验证${focus}的核心行为与回归场景。`
}

function generateTestMeta(relativePath, content) {
  const classification = classifyTestFile(relativePath)
  const fileName = basename(relativePath)

  return {
    title: buildTitle(relativePath, fileName),
    summary: buildSummary(relativePath, content, classification),
    area: classification.area,
  }
}

function formatMetaBlock(meta) {
  return [
    '/**',
    ' * @test-meta',
    ` * title: ${meta.title}`,
    ` * summary: ${meta.summary}`,
    ` * area: ${meta.area}`,
    ' */',
  ].join('\n')
}

function hasLatinWords(text) {
  return /[A-Za-z]{4,}/.test(text)
}

function hasCompleteTestMeta(content) {
  const parsed = parseTestMetaBlock(content)
  if (!parsed.title || !parsed.summary) return false
  if (parsed.summary.includes('尚无 @test-meta')) return false
  if (parsed.summary.startsWith('覆盖：')) return false
  if (hasLatinWords(parsed.title) || hasLatinWords(parsed.summary)) return false
  return true
}

function replaceOrInsertMeta(content, meta) {
  const block = formatMetaBlock(meta)
  const existing = content.match(/\/\*\*[\s\S]*?@test-meta[\s\S]*?\*\//)

  if (existing) {
    return content.replace(existing[0], block)
  }

  const shebang = content.match(/^#![^\n]*\n/)
  if (shebang) {
    return shebang[0] + block + '\n' + content.slice(shebang[0].length)
  }

  return `${block}\n${content}`
}

export {
  generateTestMeta,
  formatMetaBlock,
  hasCompleteTestMeta,
  replaceOrInsertMeta,
}
