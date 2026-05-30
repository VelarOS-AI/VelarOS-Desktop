/**
 * WorkspaceKernelTools。
 *
 * 这里把 @velaros/workspace 内核能力包装成 VelaTool，替代旧的 CodingEditTools /
 * CodingAdvancedEditTools / FuzzyPatchTools / CodeSymbolTools，统一走内核事务模型。
 *
 * 内核事务编辑流程：
 *   1. 准备编辑 —— 暂存操作、生成 diff，不写盘
 *   2. 校验 ——（可选）对事务暂存内容运行校验器
 *   3. 应用编辑 —— 通过 revision 与锁检查后写入
 *   4. 一步提交 —— 准备、校验，通过后应用
 *   5. 回滚 —— 撤销已应用的事务
 *
 * 本模块面向模型的工具描述和 schema `.describe()` 文案统一使用中文。
 */
import { type z } from 'zod'

import { executeWorkspaceRead, executeWorkspaceRunBatch } from '@velaros/workspace'

import { executeCommitEditWithGating } from './commitGating'
import type { WorkspaceAmendEditInput, WorkspaceCommitEditInput, WorkspacePrepareEditInput } from './KernelTools'
import {
  applyWorkspaceToolDescriptionDetail,
  buildWorkspaceFileTree,
  combineWorkspaceDiffResults,
  normalizeWorkspacePrepareEditGuided,
  normalizeWorkspacePrepareEditPreset,
  resolveWorkspaceSearchExcludes,
  toolDescription,
  WorkspaceAmendEditSchema,
  WorkspaceCommitEditSchema,
  WorkspaceInspectEvidenceProtocol,
  WorkspacePrepareEditGuidedSchema,
  WorkspacePrepareEditPresetSchema,
  WorkspacePrepareEditSchema,
  WorkspaceReadCapability,
  WorkspaceToolDescriptionDetail,
  WorkspaceTransactionAmendCapability,
  WorkspaceTransactionApplyCapability,
  WorkspaceTransactionBatchCapability,
  WorkspaceTransactionCommitCapability,
  WorkspaceTransactionInspectCapability,
  WorkspaceTransactionPrepareCapability,
  WorkspaceTransactionRollbackCapability,
  WorkspaceTransactionValidateCapability,
  wsTool,
} from './KernelTools'
import { codingToolHelper } from './Tool'
import { attachSystemToolSuggestion } from './ToolRequirements'
import type { VelaTool } from './Types'
import {
  desktopApplyEditSchema,
  desktopBuildEvidenceSchema,
  desktopDiffSchema,
  desktopListFilesSchema,
  desktopReadSchema,
  desktopResolveTargetSchema,
  desktopRollbackSchema,
  desktopRunBatchSchema,
  desktopSearchSchema,
  desktopStatSchema,
  desktopSymbolsSchema,
  desktopValidateSchema,
  workspaceDesktopInputSchemas,
} from './workspaceDesktopExtensions'
import { defineWorkspaceVelaTool } from './workspaceToolMiddleware'

// ---------------------------------------------------------------------------
// Read / inspect tools
// ---------------------------------------------------------------------------

/** velaros_workspace_status */
const workspaceStatus: VelaTool<Record<string, never>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '返回当前工作区内核状态，包括 root、事务数、target 数、活跃文件锁、插件、适配器和校验器。',
    suitable: [
      '需要确认当前活跃工作区、内核是否初始化、插件/校验器/适配器是否加载。',
      '需要排查是否存在活跃文件锁或未清理的事务计数。',
    ],
    forbidden: [
      '不要用它读取文件内容、查看 diff 或修改文件。',
      '不要把返回值当作持续订阅；它只是调用瞬间的状态快照。',
    ],
    usage: ['无参数调用。根据返回的 locks、transactions、plugins 等字段决定下一步排查或编辑动作。'],
    examples: ['检查当前 root 与 locks，确认同一路径是否正被某个 apply/rollback 短暂持锁。'],
    notes: ['返回的是调用瞬间的状态快照。'],
  }),
  schema: workspaceDesktopInputSchemas[wsTool.status],
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: { action: wsTool.status },
  execute: async ({ kernel }) => kernel.status(),
})

/** 统一的工作区读取工具：单文件读取也走 paths 数组。 */
const workspaceRead: VelaTool<z.infer<typeof desktopReadSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '读取工作区内文本快照，并返回 content、path、range 与 snapshot.revision，供后续编辑按版本锚定。',
    suitable: [
      '编辑前需要查看文件正文或取得最新 revision。',
      '收到 BASE_REVISION_MISMATCH、stale:true 占位或怀疑文件已被其他线程改动时，需要重新读取。',
      '需要批量读取少量文件，且这些文件可以共用同一个 range/max 上界。',
    ],
    forbidden: [
      '默认禁止无界读取；必须提供 range.endLine、maxBytes、maxChars，或确认安全后显式传 allowUnbounded:true。',
      `不要用它按文件名/目录名发现路径；改用 ${wsTool.listFiles}。`,
      '不要读取二进制文件或巨大日志的整文件内容；先用 range/max 限制。',
      '不要沿用对话历史里 stale:true 的旧正文准备编辑。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      '传 paths 数组；单文件读取也使用 paths: ["src/app.ts"]。',
      '读取结果统一返回 { rootPath, count, files }，files 内每项包含 content、range 与 snapshot.revision。',
      '大文件优先用 range 限定行号，再用 maxChars/maxBytes 兜底；只有确认安全时才传 allowUnbounded:true。',
    ],
    examples: [
      '读单文件前 120 行：paths=["src/app.ts"], range={ startLine:1, endLine:120 }, maxChars=50000。',
      'revision 不一致后：重新读取同一路径并用返回的新 snapshot.revision 准备下一次编辑。',
    ],
    notes: ['返回 snapshot.revision，后续编辑应使用它锚定版本。'],
  }),
  schema: desktopReadSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.read,
    directory: true,
    revisionMismatchHints: true,
    normalizeErrors: { extra: (input) => ({ paths: toOptional(input.paths) }) },
  },
  execute: async ({ input, ctx, kernel }) =>
    executeWorkspaceRead(
      kernel,
      {
        paths: input.paths,
        range: input.range,
        maxBytes: input.maxBytes,
        maxChars: input.maxChars,
        baseRevisions: input.baseRevisions,
        trust: input.trust,
      },
      { rootPath: ctx.workspace.getRootPath() }
    ),
})

/** velaros_workspace_file_stat */
const workspaceFileStat: VelaTool<z.infer<typeof desktopStatSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '读取单个工作区路径的轻量元信息，不返回正文：类型、大小、可用行数、revision 与建议的有界读取范围。',
    suitable: [
      `未知文件大小、类型或 revision 时，先用它判断下一步是否需要 ${wsTool.read}。`,
      '需要在 list/search 命中后快速确认目标是否可读、是否二进制或是否适合按行读取。',
    ],
    forbidden: [
      '不要用它获取正文内容；需要文本时继续调用有界 read。',
      `不要用它做正文搜索；需要定位候选片段时用 ${wsTool.search}。`,
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: ['传入相对 path。返回 recommendedRead 时，可把其中的 range 作为后续 read 的起点。'],
    examples: ['先检查 src/app.ts 的 sizeBytes、lineCount、revision，再决定读取哪一段。'],
    notes: ['不返回正文内容。'],
  }),
  schema: desktopStatSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.stat,
    directory: true,
    normalizeErrors: { extra: (input) => ({ path: input.path }) },
  },
  execute: async ({ input, kernel }) => kernel.stat({ path: input.path }),
})

/** velaros_workspace_search — single canonical content search tool. */
const workspaceSearch: VelaTool<z.infer<typeof desktopSearchSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '只搜索文件正文，返回命中路径、行范围、片段和 revision；底层使用 ripgrep 与工作区内核适配器。',
    suitable: [
      '需要查找真实出现在源码、配置或文档里的字符串/正则。',
      '需要确认 replace_text/delete_text 的 oldText 是否唯一。',
      '需要用 glob、extensions 或 path 将内容搜索限制在某个子树。',
    ],
    forbidden: [
      `不要用它按目录名、文件名或路由路径发现文件；改用 ${wsTool.listFiles}。`,
      '不要把 components/pages 这类路径片段当作正文搜索条件，除非文件内容里确实会写出该字面量。',
      '避免在整仓库运行过宽正则；先用 path/glob/extensions/maxResults 收窄。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      'query 是正文里的字面量；regex:true 时按正则解释。',
      '用 path 指定相对子树根，用 glob/extensions/excludePresets/exclude 过滤文件集合，用 maxResults 控制返回量。',
      '默认遵守 .gitignore；如需搜索被忽略文件，明确传 excludeGitignored:false，并同时用 path/glob/extensions 收窄范围。',
      'coverage 通常是测试覆盖率生成物，只有在本轮不需要分析覆盖率报告时才用 test-artifacts/common-source-noise 排除。',
      '只有在关闭默认 .gitignore 且宽范围扫描时，才可能返回 needs_model_review；请缩小范围或补排除项后重试。',
      'caseSensitive 控制大小写；不确定时先用较窄 query 搜，再扩大范围。',
    ],
    examples: [
      '查找某个导入来源：query="from \\"@/lib/api\\"", extensions=["ts","tsx"], maxResults=50。',
      '验证唯一旧文本：query="function normalizePath", path="packages/workspace/src", maxResults=10。',
    ],
    notes: ['搜索对象是文件正文，不是路径名。'],
  }),
  schema: desktopSearchSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.search,
    directory: true,
    discoveryPreflight: (input) => input,
  },
  execute: async ({ input, ctx, kernel }) => {
    const extGlobs = (input.extensions ?? []).map((ext) => `**/*.${ext.replace(/^\./, '')}`)
    const include = [...(input.glob ? [input.glob] : []), ...extGlobs]
    const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
    const result = await kernel.search({
      query: input.query,
      regex: input.regex,
      maxResults: input.maxResults,
      include: optionalWhen(!include.isEmpty, include),
      exclude,
      excludeGitignored: input.excludeGitignored,
      root: input.path,
      caseSensitive: input.caseSensitive,
    })
    const decorated = attachSystemToolSuggestion(result, ctx)
    return decorated.truncated
      ? {
          ...decorated,
          hint: '结果已截断（触达条数上限）；请收窄 glob/path/extensions 或增大 maxResults，优先缩小范围再分页手工搜。',
        }
      : decorated
  },
})

/** velaros_workspace_list_files — list directory entries or discover paths by name/glob/extension. */
const workspaceListFiles: VelaTool<z.infer<typeof desktopListFilesSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '在工作区根下列目录，或按路径/文件名/目录名/glob/扩展名发现文件与目录。',
    suitable: [
      '需要找文件、目录、路由路径或某类扩展名文件。',
      '需要列出某个目录的直接子项或有限深度子树。',
      '内容搜索找不到路径形关键词时，需要改按路径发现。',
    ],
    forbidden: [
      `不要用它搜索文件正文；改用 ${wsTool.search}。`,
      '不要递归遍历时省略 limit；使用 query、glob 或 extensions 时必须提供 maxDepth。',
      '不要假设默认深度能到达深层目录；maxDepth 要覆盖目标路径深度。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      '不带 query/glob/extensions 时是列目录模式；path 默认 "."，recursive/maxDepth 控制遍历。',
      '带 query/glob/extensions 时是发现模式；schema 要求提供 maxDepth，可用 entryTypes 限定 file/directory。',
      '默认遵守 .gitignore；如果 path 明确指向某个子目录，则默认允许直接进入该子树。',
      'include 用来收窄候选集合，exclude/excludePresets 用来额外排除。',
      'view:"tree" 会把返回结果组织成目录树；默认 view:"flat" 返回扁平路径列表。',
      '用 pathMatchMode 在 contains、exact、fuzzy 间选择路径匹配策略。',
      '只有在关闭默认 .gitignore 且宽范围扫描时，才可能返回 needs_model_review；请缩小范围或补排除项后重试。',
    ],
    examples: [
      '找 pages 目录：query="pages", entryTypes=["directory"], maxDepth=10, limit=50。',
      '找测试文件：glob="**/*.test.ts", maxDepth=12, limit=100。',
    ],
    notes: ['发现路径和列目录统一使用这一入口。'],
  }),
  schema: desktopListFilesSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.listFiles,
    directory: true,
    discoveryPreflight: (input) => ({
      ...input,
      recursive: input.recursive || !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length),
    }),
  },
  execute: async ({ input, ctx }) => {
    const hasFilters = !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length)
    const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
    const view = input.view ?? 'flat'

    if (hasFilters) {
      const {
        confirmRisk: _confirmRisk,
        cwd: _cwd,
        exclude: _exclude,
        excludePresets: _excludePresets,
        limit: _limit,
        maxDepth: _maxDepth,
        recursive: _recursive,
        view: _view,
        ...discoveryInput
      } = input
      void _confirmRisk
      void _cwd
      void _exclude
      void _excludePresets
      void _limit
      void _maxDepth
      void _recursive
      void _view
      const entries = await ctx.workspace.findFiles({
        ...discoveryInput,
        exclude,
        limit: input.limit * 8,
        maxDepth: input.maxDepth ?? 12,
      })
      const mapped = entries.map((entry) => ({ path: entry.path, type: entry.type }))
      const { results, truncated } = codingToolHelper.limitResults(mapped, input.limit)
      return {
        rootPath: ctx.workspace.getRootPath(),
        mode: 'find' as const,
        view,
        count: results.length,
        truncated,
        ...(view === 'tree'
          ? { tree: buildWorkspaceFileTree(results, input.path) }
          : { entries: results }),
      }
    }

    const entriesWithSentinel = await ctx.workspace.listFiles({
      path: input.path,
      include: input.include,
      exclude,
      excludeGitignored: input.excludeGitignored,
      recursive: input.recursive,
      maxDepth: input.maxDepth,
      limit: input.limit + 1,
    })
    const truncated = entriesWithSentinel.length > input.limit
    const slice = truncated ? entriesWithSentinel.slice(0, input.limit) : entriesWithSentinel
    return {
      rootPath: ctx.workspace.getRootPath(),
      mode: 'list' as const,
      view,
      count: slice.length,
      truncated,
      ...(view === 'tree'
        ? { tree: buildWorkspaceFileTree(slice, input.path) }
        : { entries: slice.map((entry) => ({ path: entry.path, type: entry.type })) }),
    }
  },
})

/** velaros_workspace_symbols */
const workspaceSymbols: VelaTool<z.infer<typeof desktopSymbolsSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '列出单个文件中由适配器抽取的代码符号，例如函数、类、变量、类型等。',
    suitable: [
      '准备按符号名定位、替换或插入代码，需要先确认 name/kind/container。',
      '需要在多个同名符号中选择正确的容器或类型。',
    ],
    forbidden: [
      `不要用它搜索任意正文或跨文件查找；正文用 ${wsTool.search}，路径用 ${wsTool.listFiles}。`,
      `不要假设所有语言/文件都有适配器符号；无符号时改用 ${wsTool.read}、${wsTool.search} 或 ${wsTool.resolveTarget} 的文本锚点。`,
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      `传入相对工作区根的 path。根据返回的符号信息再调用 ${wsTool.resolveTarget} 或 ${wsTool.prepareEdit} 的符号类 operation。`,
    ],
    examples: [
      '在修改 parseConfig 前，先对 path="src/config.ts" 列符号，确认 parseConfig 的 kind 与 container。',
    ],
    notes: ['符号质量取决于对应语言适配器。'],
  }),
  schema: desktopSymbolsSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.symbols,
    normalizeErrors: { extra: (input) => ({ path: input.path }) },
  },
  execute: async ({ input, kernel }) => kernel.listSymbols(input.path),
})

/** velaros_workspace_resolve_target */
const workspaceResolveTarget: VelaTool<z.infer<typeof desktopResolveTargetSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '把符号名、行范围或文本锚点解析成带版本的 targetId，用于后续证据收集和编辑事务。',
    suitable: [
      '需要把用户描述的函数、类、片段或行范围变成稳定可引用目标。',
      '准备做符号级编辑、目标附近插入，或构建 EvidencePack。',
      '已知同文件可能被其他线程同时修改，并且能用符号/文本锚点表达目标时，用它减少裸行号漂移风险。',
    ],
    forbidden: [
      `不要用它发现文件路径或搜索正文全集；先用 ${wsTool.listFiles} 或 ${wsTool.search}。`,
      '不要在文件 revision 已变化后继续沿用旧 targetId；先 read 或重新 resolve。',
      '不要在有明确符号/唯一文本锚点时，为同文件并发场景选择裸行范围作为首选。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      '传 path，并在 target 里提供 symbol、exactSnippet、anchors 或 lineHint；expectedMatches 可要求唯一或指定匹配数。',
      `将返回的 targetId 传给 ${wsTool.buildEvidence} 或 ${wsTool.prepareEdit}.operations[].targetId。`,
      '如果 expectedMatches 失败，先缩小 target 或重新读取上下文。',
    ],
    examples: [
      '按符号定位：target={ symbol:{ name:"runWithLease", kind:"function" } }, expectedMatches=1。',
      '按唯一文本片段定位：target={ exactSnippet:"const WorkspaceReadCapability =" }, expectedMatches=1。',
      '按行范围定位：target={ lineHint:{ startLine:10, endLine:20 } }。',
    ],
    notes: ['返回的 targetId 只在文件 revision 未变化时可靠。'],
  }),
  schema: desktopResolveTargetSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.resolveTarget,
    normalizeErrors: { extra: (input) => ({ path: input.path }) },
  },
  execute: async ({ input, kernel }) => kernel.resolveTarget(input),
})

/** velaros_workspace_build_evidence */
const workspaceBuildEvidence: VelaTool<z.infer<typeof desktopBuildEvidenceSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '在 list/search/read/resolve_target 之后构建紧凑 EvidencePack；用 targetId 或 path+range 搭配 include.currentWindow 捕获目标附近上下文、revision 与 citation。',
    suitable: [
      `准备复杂补丁，需要比单次 ${wsTool.read} 更聚焦且可追溯的目标上下文。`,
      '需要把目标窗口、上下文窗口、revision、citation 打成一个证据包供后续编辑引用。',
      `希望把证据包 id 传入 ${wsTool.prepareEdit}，帮助补丁策略选择正确范围。`,
    ],
    forbidden: [
      `不要把它当作完整文件读取；需要正文细节时仍用 ${wsTool.read}。`,
      '简单一两行、上下文已足够明确的改动不必强制构建证据包。',
      '不要传过宽 editScope 让证据包变成低信号上下文。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      `优先传 ${wsTool.resolveTarget} 返回的 targetId；没有 targetId 时传 path+range。`,
      'include.currentWindow=true 会读取目标前后窗口；windowLinesBefore/windowLinesAfter 控制窗口大小。',
      'editScope.allowedFiles/forbiddenFiles 限定编辑范围，不用于扩大上下文读取。',
      `把返回的 evidenceId 传给 ${wsTool.prepareEdit}.evidenceId。`,
    ],
    examples: [
      '替换函数实现前：target={ targetId }, include={ currentWindow:true, windowLinesBefore:8, windowLinesAfter:12 }。',
    ],
    notes: ['EvidencePack 用于聚焦后续编辑，不替代完整读取。'],
  }),
  schema: desktopBuildEvidenceSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: { action: wsTool.buildEvidence, directory: true },
  execute: async ({ input, kernel }) => {
    const { cwd: _cwd, ...evidenceInput } = input
    void _cwd
    return kernel.buildEvidencePack(evidenceInput)
  },
})

/** velaros_workspace_prepare_edit */
const workspacePrepareEdit: VelaTool<WorkspacePrepareEditInput> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-edit',
    description: `将一项或多项编辑操作暂存为事务并返回完整 diff；本工具不写盘，真正写入由 ${wsTool.applyEdit} 完成。`,
    suitable: [
      '已经读取到足够上下文和最新 revision，需要生成可审阅的补丁事务。',
      '常规单线程/无已知同文件并发时，选择最贴合语义、最清楚、最容易验证的 operation。',
      '只有当上下文明确知道其他项目线程、session 线程或 team worker 正在/可能同时修改同一文件时，才优先选择排队后更容易安全重放的 operation。',
      '需要先 dryRun:true 查看 diff，或传 evidenceId 提高复杂编辑的定位质量。',
    ],
    forbidden: [
      '不要把“排队友好”当成所有编辑的默认偏好；如果只有自己在改，按任务语义选最合适的工具即可。',
      '已知同文件并发且存在唯一 oldText、anchorText、符号名或 import 语义时，不要优先使用裸行号/range 这类容易漂移的定位。',
      '不要用 append_text/prepend_text 代替有明确结构位置的代码修改；它们只适合自然追加/前置的文本。',
      `不要使用 stale:true 占位或过期正文准备补丁；先 ${wsTool.read} 取得正文和 snapshot.revision。`,
      '不要用 create_file overwrite:true、delete_file 或 rename_file 表达普通文本修改，除非任务明确要求文件级操作。',
    ],
    usage: [
      `operations 每项包含 operation、可选 targetId、constraints、reason；targetId 来自 ${wsTool.resolveTarget}。`,
      'operation.type 可用：replace_text、delete_text、insert_text、insert_text_at_anchor、append_text、prepend_text、replace_symbol、insert_before_symbol、insert_after_symbol、add_import、remove_import、create_file、delete_file、rename_file、json_patch、custom。',
      '排队可重放候选：replace_text(oldText 唯一)、delete_text(oldText 唯一)、符号类 operation、insert_text_at_anchor(anchorText 唯一)、add_import/remove_import、append_text/prepend_text。apply 时若 revision 已变，内核会尝试在最新快照上重放；失败会要求重新读取。',
      '非并发或不适合重放时，可以使用更直接的 targetId/range/json_patch/custom；关键是 diff 要准确、可审阅。',
      'custom 是扩展点，不是内置通用编辑方式；只有当前工作区注册了能处理该 payload 的 adapter/strategy 时才使用。',
      '如果返回 needs_model_review，表示工具尚未生成事务；请缩小编辑范围/更换 operation，或确认必要后带 confirmRisk:true 重试。',
      `baseRevision 应来自最近一次 ${wsTool.read} 的 snapshot.revision；dryRun:true 只看 diff，不暂存事务。`,
    ],
    examples: [
      '普通单线程替换：operation={ type:"replace_text", path:"src/a.ts", oldText:"return false", newText:"return true" }。',
      '已知同文件并发时插入：operation={ type:"insert_text_at_anchor", path:"src/a.ts", anchorText:"export function run()", position:"before", text:"// note\\n", expectedMatches:1 }。',
      '自然追加文档项：operation={ type:"append_text", path:"CHANGELOG.md", text:"\\n- Fix workspace queueing.\\n", skipIfAlreadyPresent:true }。',
    ],
    notes: [
      `如果 ${wsTool.applyEdit} 返回 BASE_REVISION_MISMATCH，重新 ${wsTool.read} 受影响文件并基于新 revision 准备新事务。`,
      `如果 ${wsTool.applyEdit} 返回 rebasedFiles，继续编辑前重新读取这些路径，确保后续上下文与最新磁盘一致。`,
    ],
  }),
  schema: WorkspacePrepareEditSchema,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'workspace-edit',
        description: '准备一个简单 replace_text 编辑事务。',
        suitable: ['只需要把文件中的唯一旧文本替换为新文本。'],
        forbidden: ['不要用于符号、import、JSON 或多操作编辑。'],
        usage: ['传 path、oldText、newText；可传 baseRevision。'],
        examples: ['preset({ path: "src/a.ts", oldText: "return false", newText: "return true" })。'],
        notes: ['只生成 diff，不写盘。'],
      }),
      schema: WorkspacePrepareEditPresetSchema,
      normalize: normalizeWorkspacePrepareEditPreset,
    },
    guided: {
      description: toolDescription({
        categoryId: 'workspace-edit',
        description: '准备常用文本或文件编辑事务。',
        suitable: ['需要常见 replace、delete、anchor insert、append、prepend 或 create_file。'],
        forbidden: ['不要用于符号、import、JSON 或 custom 高级操作。'],
        usage: ['传 edits；每项选择对应 type 字段。'],
        examples: ['guided({ edits: [{ type: "append_text", path: "CHANGELOG.md", text: "\\n- Fix.\\n" }] })。'],
        notes: ['高级操作切换 direct 或 expert。'],
      }),
      schema: WorkspacePrepareEditGuidedSchema,
      normalize: normalizeWorkspacePrepareEditGuided,
    },
    expert: {
      description: toolDescription({
        categoryId: 'workspace-edit',
        description: '准备完整 workspace kernel 编辑事务。',
        suitable: ['需要 targetId、constraints、evidenceId、符号、import、JSON 或 custom 编辑。'],
        forbidden: ['不要在简单替换时过度使用复杂 operation。'],
        usage: ['传 operations；每项包含 operation 和可选 targetId。'],
        examples: ['expert({ operations: [{ operation: { type: "add_import", path: "src/a.ts", module: "./b", named: ["B"] } }] })。'],
        notes: ['完整能力仍只暂存事务，不写盘。'],
      }),
      schema: WorkspacePrepareEditSchema,
    },
  },
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionPrepareCapability,
  isConcurrencySafe: () => false,
  middleware: {
    action: wsTool.prepareEdit,
    mutation: { operation: 'prepare edit transaction' },
    editPreflight: (input) => input,
    directory: true,
    revisionMismatchHints: 'prepare',
  },
  execute: async ({ input, kernel }) => {
    const { cwd: _cwd, confirmRisk: _confirmRisk, ...prepareInput } = input
    void _cwd
    void _confirmRisk
    const prepared = await kernel.prepareEdit(prepareInput)
    if (input.dryRun && prepared?.transactionId) {
      kernel.discardTransaction(prepared.transactionId)
      const { transactionId: _discardedTxId, ...preview } = prepared
      void _discardedTxId
      return { ...preview, dryRun: true, discarded: true }
    }
    return prepared
  },
})

/** velaros_workspace_amend_edit */
const workspaceAmendEdit: VelaTool<WorkspaceAmendEditInput> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-edit',
    description:
      '在已有准备事务上追加一个或多个局部修补操作；修补会基于该事务的 overlay 内容生成并合并回同一个 transactionId。',
    suitable: [
      `${wsTool.commitEdit}/${wsTool.validate}/${wsTool.diff} 后模型审核发现少量问题，需要只改某个点或几个点。`,
      '校验发现可定位的小问题，想保留原事务的其他改动并重新校验。',
      '需要在 apply 前合并格式、导入、命名或小范围逻辑修正。',
    ],
    forbidden: [
      '不要用它创建独立新事务；它只能修补已有 transactionId。',
      '如果原事务范围明显错误、目标文件错误或 diff 大面积偏离，应重新准备事务而不是 amend。',
      `如果事务已 apply，请用新的 ${wsTool.commitEdit}/${wsTool.prepareEdit}，不要 amend 已应用事务。`,
    ],
    usage: [
      `传 transactionId 和 operations；operations 形状与 ${wsTool.prepareEdit} 相同，可一次追加一个或多个修补操作。`,
      '修补基于 staged overlay 计算，所以 oldText/anchor 应写事务预览后的内容，而不是磁盘旧内容。',
      `amend 后重新 ${wsTool.validate} 或继续 ${wsTool.commitEdit} 的 apply/review 流程。`,
    ],
    examples: [
      '修一个点：transactionId="tx_abc", operations=[{ operation:{ type:"replace_text", path:"src/a.ts", oldText:"bad", newText:"good" }}]。',
      '补多个点：同一次 operations 放多个 replace_text/insert_text_at_anchor/add_import。',
    ],
    notes: ['返回同一个 transactionId 的更新后 diff。'],
  }),
  schema: WorkspaceAmendEditSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionAmendCapability,
  isConcurrencySafe: () => false,
  middleware: {
    action: wsTool.amendEdit,
    editPreflight: (input) => ({
      confirmRisk: input.confirmRisk,
      operations: input.operations,
    }),
    revisionMismatchHints: 'prepare',
    normalizeErrors: { extra: (input) => ({ transactionId: input.transactionId }) },
  },
  execute: async ({ input, kernel }) => {
    const { confirmRisk: _confirmRisk, ...amendInput } = input
    void _confirmRisk
    return kernel.amendEdit(amendInput)
  },
})

const workspaceApplyEdit: VelaTool<z.infer<typeof desktopApplyEditSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-edit',
    description: '提交已暂存的编辑事务；内核获取文件锁、检查 revision，并将补丁写入磁盘。',
    suitable: [
      `${wsTool.prepareEdit} 已生成事务，diff 已审阅或风险可接受，准备真正写盘。`,
      `${wsTool.validate}/${wsTool.diff} 通过后需要完成事务。`,
      '多个线程提交同一文件时，可以让 apply 进入内核队列，由文件锁串行写入。',
    ],
    forbidden: [
      '不要直接用它创建或修改文件；它只能提交已有 transactionId。',
      'diff 未审阅、事务目标不明确或工作区尚未授权时不要 apply；risk 字段只用于模型自我审查和外部监督分析。',
      `遇到 BASE_REVISION_MISMATCH 后不要重复提交同一过期事务；先重新 ${wsTool.read} 并准备事务。`,
    ],
    usage: [
      `传 ${wsTool.prepareEdit} 返回的 transactionId。`,
      '如果返回 needs_model_review，表示工具尚未写盘；请先审阅 diff/validate，或确认必要后带 confirmRisk:true 重试。',
      '同一路径 apply 会排队持锁；如果等待期间文件 revision 变化，内核会对可重放 operation 尝试重放，否则报 BASE_REVISION_MISMATCH。',
      '读取返回的 changedFiles、oldRevisions、newRevisions；若有 rebasedFiles，继续编辑前重新读取这些文件。',
    ],
    examples: [
      '提交事务：transactionId="tx_abc123"。',
      '并发场景：两个 team worker apply 同一路径时，后到者等待锁；若补丁可安全重放则写入，否则提示重新读取。',
    ],
    notes: ['真正写盘发生在本工具。'],
  }),
  schema: desktopApplyEditSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionApplyCapability,
  isConcurrencySafe: () => false,
  middleware: {
    action: wsTool.applyEdit,
    transactionPreflight: true,
    approval: true,
    normalizeErrors: { extra: (input) => ({ transactionId: input.transactionId }) },
  },
  execute: async ({ input, kernel }) => kernel.applyEdit({ transactionId: input.transactionId }),
})

/** velaros_workspace_commit_edit */
const workspaceCommitEdit: VelaTool<WorkspaceCommitEditInput> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-edit',
    description:
      '一步完成编辑事务：生成暂存补丁、用暂存后的内容运行注册校验器，校验通过后默认自动写入磁盘。',
    suitable: [
      '已经读取足够上下文并准备直接完成一次低风险或中等范围的代码/文本修改。',
      '希望工具自动挡住括号不匹配、JSON 无效、插件语法错误、后置条件失败等可由注册校验器发现的问题。',
      '需要减少 prepare/validate/apply 三段式往返，同时仍保留事务 ID 和版本锁语义。',
    ],
    forbidden: [
      `用户明确要求先人工审阅 diff 时，仍使用 ${wsTool.prepareEdit} → ${wsTool.diff}/${wsTool.validate} → ${wsTool.applyEdit}。`,
      '不要期待 workspace 核心内置某门语言的完整语义检查；语言/类型/格式能力来自外部注册的 adapter/validator 插件。',
      `遇到 BASE_REVISION_MISMATCH 后不要重复提交同一过期参数；先重新 ${wsTool.read} 并基于最新 revision 重建编辑。`,
    ],
    usage: [
      `${wsTool.commitEdit} 的 operations 与 ${wsTool.prepareEdit} 相同；路径仍必须写在 operation.path 内或通过 targetId 定位。`,
      '默认 autoApply:true：只有校验通过且事务低风险、单文件、小变更时才自动 apply；其他情况返回 needs_model_review，不写盘。',
      '默认 autoFix:true：仅对本轮运行的校验器尝试自动修复，并基于 overlay 合入同一事务后重新 validate。',
      'Prettier/ESLint 属于最终整理检查，默认不在 commit_edit 里运行或修复；只有显式传入 checks:["external.prettier"]、checks:["external.eslint"] 时才运行。',
      'autoApply:false 可只生成并校验事务；返回 transactionId 后可继续 diff 或手动 apply。',
      'split:auto 会按文件/target/operation 自动拆成子事务；任一子事务需要审核时，本轮不会写盘。',
      'checks/postconditions 只表达要运行的校验；实际能力由当前工作区注册插件决定。',
      `如果返回 needs_model_review，模型应审阅 diagnostics/diff；局部问题用 ${wsTool.amendEdit} 给对应 transactionId 追加一个或多个修补 operation。`,
    ],
    examples: [
      '一步替换并校验：operations=[{ operation:{ type:"replace_text", path:"src/a.ts", oldText:"return false", newText:"return true" }}]。',
      '带后置条件：postconditions=[{ type:"must_contain", value:"export function" }]。',
    ],
    notes: ['autoApply 默认开启，但高风险或需审核事务不会自动写盘。'],
  }),
  schema: WorkspaceCommitEditSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionCommitCapability,
  isConcurrencySafe: () => false,
  middleware: {
    action: wsTool.commitEdit,
    mutation: { operation: 'commit edit transaction' },
    editPreflight: (input) => ({
      confirmRisk: input.confirmRisk,
      operations: input.operations,
    }),
    directory: true,
  },
  execute: async ({ input, ctx, kernel }) => {
    const shouldAutoApply = input.autoApply ?? true
    const shouldAutoFix = input.autoFix ?? true
    const splitMode = input.split ?? 'auto'
    return executeCommitEditWithGating({
      kernel,
      ctx,
      input,
      shouldAutoApply,
      shouldAutoFix,
      splitMode,
    })
  },
})

/** velaros_workspace_validate */
const workspaceValidate: VelaTool<z.infer<typeof desktopValidateSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '对已暂存事务或一组路径运行工作区注册的校验器，返回诊断和检查结果。',
    suitable: [
      `${wsTool.prepareEdit} 后、${wsTool.applyEdit} 前，需要确认语法、格式、类型或自定义检查是否通过。`,
      '修改后需要对一组路径做只读验证。',
      '需要用 postconditions 表达额外后置条件。',
    ],
    forbidden: [
      `不要把它当成读取文件内容或查看 diff 的工具；分别用 ${wsTool.read} 或 ${wsTool.diff}。`,
      '不要认为 validate 通过就等于业务逻辑完全正确；它只覆盖已注册校验器。',
      '不要用它修改文件；本工具只读。',
    ],
    usage: [
      '传 transactionId 校验某个暂存事务，或传 paths 校验指定相对路径。',
      'postconditions 可附加结构化条件；返回 ok、diagnostics、checks。',
      '如果返回错误诊断，重新读取相关上下文并准备修复事务。',
    ],
    examples: [
      '提交前校验事务：transactionId="tx_abc123"。',
      '校验两个文件：paths=["src/a.ts","src/b.ts"]。',
    ],
    notes: ['只运行已注册校验器。'],
  }),
  schema: desktopValidateSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionValidateCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.validate,
    normalizeErrors: {
      extra: (input) => ({
        transactionId: toOptional(input.transactionId),
        paths: toOptional(input.paths),
      }),
    },
  },
  execute: async ({ input, ctx, kernel }) => {
    const result = await kernel.validate(input)
    return attachSystemToolSuggestion(result, ctx)
  },
})

/**
 * velaros_workspace_rollback
 *
 * 回滚已应用事务。语义上是“撤销”操作而非新增写入，因此当前实现选择不再调用
 * prepareWorkspaceMutation 弹出确认——但仍依赖 kernel 内部的事务状态校验，
 * 只有 status='applied' 的事务才能回滚成功。
 */
const workspaceRollback: VelaTool<z.infer<typeof desktopRollbackSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-edit',
    description: '回滚一项已应用的事务，按事务补丁历史恢复受影响文件。',
    suitable: ['刚 apply 的事务需要撤销。', '验证或用户反馈确认某个已应用事务不应保留。'],
    forbidden: [
      '不要用它撤销非内核事务产生的手工改动或 git 改动。',
      '不要对未应用、未知或已经回滚的 transactionId 调用。',
      `如果同一路径在该事务后又有重要新改动，先用 ${wsTool.read} 或 ${wsTool.diff} 确认；回滚会写回事务记录中的旧内容。`,
    ],
    usage: [
      '传已成功 apply 的 transactionId。',
      '内核会对受影响路径加锁，回滚成功后返回 changedFiles。',
      `回滚后如需继续编辑，重新 ${wsTool.read} 相关文件取得最新 revision。`,
    ],
    examples: ['撤销刚应用的事务：transactionId="tx_abc123"。'],
    notes: ['只能回滚 status=applied 的内核事务。'],
  }),
  schema: desktopRollbackSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionRollbackCapability,
  isConcurrencySafe: () => false,
  middleware: {
    action: wsTool.rollback,
    normalizeErrors: { extra: (input) => ({ transactionId: input.transactionId }) },
  },
  execute: async ({ input, kernel }) => kernel.rollback(input),
})

/** velaros_workspace_diff */
const workspaceDiff: VelaTool<z.infer<typeof desktopDiffSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '返回指定事务或会话事务集合的统一 diff、变更文件和变更行数。',
    suitable: [
      `${wsTool.applyEdit} 前需要审阅 ${wsTool.prepareEdit} 生成的补丁。`,
      `${wsTool.applyEdit} 后需要核对某个事务的改动范围。`,
      'orchestrator/team 会话中需要只查看本会话登记过的事务集合。',
    ],
    forbidden: [
      `不要用它读取文件当前完整内容；用 ${wsTool.read}。`,
      'Orchestrator 模式下不要省略 transactionId 或 sessionTransactionIds，避免读取全局事务 diff。',
      `如果 ${wsTool.applyEdit} 返回 rebasedFiles 且需要继续编辑，不要只看旧 diff；重新 ${wsTool.read} 实际文件。`,
    ],
    usage: [
      '传 transactionId 查看单个事务。',
      '传 sessionTransactionIds 合并查看当前会话内多个事务。',
      '返回 diff 可用于人工审阅、风险判断或生成验证摘要。',
    ],
    examples: [
      '查看单个事务 diff：transactionId="tx_abc123"。',
      '查看会话内多个事务：sessionTransactionIds=["tx_a","tx_b"]。',
    ],
    notes: ['返回 diff、变更文件和变更行数。'],
  }),
  schema: desktopDiffSchema,
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionInspectCapability,
  isConcurrencySafe: () => true,
  middleware: {
    action: wsTool.diff,
    normalizeErrors: {
      extra: (input) => ({ transactionId: toOptional(input.transactionId) }),
    },
  },
  execute: async ({ input, kernel }) => {
    if (input.sessionTransactionIds && !input.sessionTransactionIds.isEmpty) {
      const results = await Promise.all(
        input.sessionTransactionIds.map((transactionId) => kernel.diff({ transactionId }))
      )
      return combineWorkspaceDiffResults(results)
    }
    return kernel.diff({ transactionId: input.transactionId })
  },
})

/**
 * velaros_workspace_run_batch
 *
 * 把多个 kernel 操作组织成 DAG 并按依赖顺序运行。这里同样依赖 batch 中包含的
 * prepare/apply 任务在自身路径上完成审批；外层不再统一弹一次工作区授权，
 * 由 kernel 在每个写任务前根据 withApprovalContext 注入的执行环境处理。
 */
const workspaceRunBatch: VelaTool<z.infer<typeof desktopRunBatchSchema>> = defineWorkspaceVelaTool({
  description: toolDescription({
    categoryId: 'workspace-execute',
    description:
      '按依赖关系 DAG 批量执行内核任务，并用 concurrency 控制并发度；可选 atomic 回滚本轮已应用写入。',
    suitable: [
      '多文件重构中有清晰依赖链，想把 read/search/resolve/prepare/apply/validate 编排成批处理。',
      '多个只读任务可以并发，写任务依赖关系明确。',
      '需要 atomic:true 在批次失败时尽量回滚本轮已经应用的事务。',
    ],
    forbidden: [
      '简单单文件编辑不要使用 batch；直接 read/prepare/diff/validate/apply 更清楚。',
      '需要逐步让用户审阅每个 diff 或处理交互式决策时不要把全部步骤塞进 batch。',
      '不要用 batch 逃避同文件并发设计；已知同文件并发时仍要在 prepare 里选合适的可重放 operation，并用 dependsOn 表达真实依赖。',
    ],
    usage: [
      'tasks 每项包含 id、op、可选 dependsOn；op.kind 可为 read、search、resolve、prepare、apply、validate、rollback。',
      '用 dependsOn 串起 prepare -> validate/diff -> apply 等顺序；相互独立的只读任务可并发。',
      'concurrency 限制同时运行任务数；atomic:true 时失败会尝试回滚本批已应用事务。',
    ],
    examples: [
      '并行读取两个文件后分别准备补丁：readA/readB 无依赖，prepareA 依赖 readA，prepareB 依赖 readB。',
      '同一事务链：prepare1 -> validate1 -> apply1，分别用 dependsOn 表达。',
    ],
    notes: ['外层不替代每个写任务自身的审批与校验。'],
  }),
  schema: desktopRunBatchSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionBatchCapability,
  isConcurrencySafe: () => false,
  middleware: {
    action: wsTool.runBatch,
    approval: true,
  },
  execute: async ({ input, ctx, kernel }) =>
    executeWorkspaceRunBatch(kernel, input, {
      rootPath: ctx.workspace.getRootPath(),
    }),
})

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const rawWorkspaceKernelTools = {
  [wsTool.status]: workspaceStatus,
  [wsTool.read]: workspaceRead,
  [wsTool.stat]: workspaceFileStat,
  [wsTool.search]: workspaceSearch,
  [wsTool.listFiles]: workspaceListFiles,
  [wsTool.symbols]: workspaceSymbols,
  [wsTool.resolveTarget]: workspaceResolveTarget,
  [wsTool.buildEvidence]: workspaceBuildEvidence,
  [wsTool.prepareEdit]: workspacePrepareEdit,
  [wsTool.amendEdit]: workspaceAmendEdit,
  [wsTool.commitEdit]: workspaceCommitEdit,
  [wsTool.applyEdit]: workspaceApplyEdit,
  [wsTool.validate]: workspaceValidate,
  [wsTool.rollback]: workspaceRollback,
  [wsTool.diff]: workspaceDiff,
  [wsTool.runBatch]: workspaceRunBatch,
}

const workspaceKernelTools = applyWorkspaceToolDescriptionDetail(
  rawWorkspaceKernelTools,
  WorkspaceToolDescriptionDetail
)
export { workspaceKernelTools }
