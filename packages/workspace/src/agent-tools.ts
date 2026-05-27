import type { WorkspaceKernel } from './core/workspace.js'
import type { ObserveInput, ReadInput, SearchInput } from './types/io.js'

export interface AgentToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  execute(input: any): Promise<unknown>
}

const schema = (
  properties: Record<string, unknown>,
  required: string[] = [],
  extra: Record<string, unknown> = {}
) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: true,
  ...extra,
})

const CommitEditFinalizerCheckIds = new Set(['external.prettier', 'external.eslint'])
const CommitEditNoDefaultValidatorCheck = '__velaros_commit_edit_no_default_finalizers__'

interface StructuredToolDescriptionSpec {
  description: string
  suitable?: string[]
  forbidden?: string[]
  usage?: string[]
  examples?: string[]
  protocol?: string[]
  notes?: string[]
}

function renderToolDescription(spec: StructuredToolDescriptionSpec): string {
  const section = (title: string, items: string[] | undefined) => {
    const normalizedItems = (items ?? []).map((item) => item.trim()).filter(Boolean)
    return normalizedItems.length
      ? `${title}：\n${normalizedItems.map((item) => `- ${item}`).join('\n')}`
      : null
  }

  return [
    `描述：${spec.description.trim()}`,
    section('适合', spec.suitable),
    section('禁止', spec.forbidden),
    ...(spec.protocol?.length ? [section('强制流程', spec.protocol)] : []),
    section('用法', spec.usage),
    section('示例', spec.examples),
    ...(spec.notes?.length ? [section('注意', spec.notes)] : []),
  ]
    .filter((section): section is string => Boolean(section))
    .join('\n\n')
}

const WorkspaceInspectProtocol = [
  'list_files/search -> file_stat/read(bounded) -> resolve_target -> build_evidence。',
  'list_files/search 只负责定位候选；file_stat 只取轻量 metadata；read 必须按 range、maxBytes 或 maxChars 有界。',
  'resolve_target 产生带 revision 的 targetId；build_evidence 产生目标附近上下文、revision、citation 与 EvidencePack。',
  '证据不足、低置信或互相矛盾时，改写 query、收窄 filter 或读取相邻 bounded range 后再回答或编辑。',
]

function workspaceInspectDescription(
  spec: Omit<StructuredToolDescriptionSpec, 'protocol'> & { protocol?: string[] }
): string {
  return renderToolDescription({
    ...spec,
    protocol: [...WorkspaceInspectProtocol, ...(spec.protocol ?? [])],
  })
}

async function resolveCommitValidationChecks(
  workspace: WorkspaceKernel,
  checks: string[] | undefined
): Promise<{ checks?: string[]; deferredFinalizerChecks: string[] }> {
  if (checks?.length) return { checks, deferredFinalizerChecks: [] }

  const status = await workspace.status()
  const checksWithoutFinalizers = status.validators.filter(
    (validator) => !CommitEditFinalizerCheckIds.has(validator)
  )
  return {
    checks:
      checksWithoutFinalizers.length > 0
        ? checksWithoutFinalizers
        : [CommitEditNoDefaultValidatorCheck],
    deferredFinalizerChecks: status.validators.filter((validator) =>
      CommitEditFinalizerCheckIds.has(validator)
    ),
  }
}

const editOperationSchema = {
  type: 'object',
  properties: {
    targetId: {
      type: 'string',
      description:
        'Optional resolved target id from velaros_workspace_resolve_target. When present, operation.path is usually not needed.',
    },
    operation: {
      type: 'object',
      description:
        'Edit operation payload. If targetId is omitted, put the target path inside this object as operation.path; a sibling path next to operation is ignored.',
      properties: {
        type: {
          type: 'string',
          description:
            'Operation type, for example replace_text, delete_text, insert_text_at_anchor, append_text, prepend_text, json_patch, replace_symbol, add_import, create_file, delete_file, or rename_file.',
        },
        path: {
          type: 'string',
          description:
            'Relative file path for text/JSON/import operations when no targetId is supplied. This belongs inside operation, not next to operation.',
        },
      },
      required: ['type'],
      additionalProperties: true,
    },
  },
  required: ['operation'],
  additionalProperties: true,
}

const prepareEditExample = {
  operations: [
    {
      operation: {
        type: 'replace_text',
        path: 'src/auth.ts',
        oldText: 'return false',
        newText: 'return true',
      },
    },
  ],
}

async function executeRead(workspace: WorkspaceKernel, input: ReadInput & { paths?: string[] }) {
  if (Array.isArray(input.paths) && input.paths.length > 0) {
    const { paths, ...rest } = input
    const files = await Promise.all(paths.map((path: string) => workspace.read({ ...rest, path })))
    return { count: files.length, files }
  }
  return workspace.read(input)
}

export function createAgentTools(workspace: WorkspaceKernel): AgentToolDefinition[] {
  return [
    {
      name: 'velaros_workspace_status',
      description: '返回工作区内核状态：已加载插件、校验器、锁、目标与事务计数等。',
      inputSchema: schema({}),
      execute: () => workspace.status(),
    },
    {
      name: 'velaros_workspace_read',
      description: workspaceInspectDescription({
        description:
          '读取磁盘文件内容并附带 snapshot.revision 供稳定编辑。单文件用 path，批量用 paths；必须设置 range.maxBytes/maxChars 等上界。',
        suitable: ['需要读取已定位文件的有界正文窗口。', '编辑前需要取得最新 revision。'],
        forbidden: ['不要用于路径发现或正文搜索。', '不要无界读取整文件。'],
        usage: ['传 path 或 paths，并设置 range、maxBytes 或 maxChars。'],
        examples: ['读取 src/app.ts 前 120 行并保留 snapshot.revision。'],
      }),
      inputSchema: schema({
        path: { type: 'string', description: '读单文件时的相对路径' },
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: '批量相对路径（与 path 互斥）',
        },
        range: { type: 'object' },
        baseRevision: { type: 'string' },
        maxBytes: { type: 'number' },
        trust: { type: 'object' },
      }),
      execute: (input: ReadInput & { paths?: string[] }) => executeRead(workspace, input),
    },
    {
      name: 'velaros_workspace_file_stat',
      description: workspaceInspectDescription({
        description:
          'Get lightweight metadata for one workspace path before reading content: type, size, line count when cheap, revision, and a recommended bounded read range.',
        suitable: ['未知文件大小、类型、行数或 revision 时先检查。'],
        forbidden: ['不要用它获取正文。', '不要用它做正文搜索。'],
        usage: ['传相对 path；有 recommendedRead 时作为后续 read 的起点。'],
        examples: ['检查 src/app.ts 的 sizeBytes、lineCount 和 recommendedRead。'],
      }),
      inputSchema: schema({ path: { type: 'string' } }, ['path']),
      execute: (input) => workspace.stat(input),
    },
    {
      name: 'velaros_workspace_list_files',
      description: workspaceInspectDescription({
        description:
          '在工作区根下列目录或按文件名/glob 发现路径。查找 pages/、路由等目录时请配合过滤与 maxDepth；不要用正文搜索代替路径发现。',
        suitable: ['需要按文件名、目录名、glob 或扩展名发现路径。'],
        forbidden: ['不要用它搜索文件正文。', '不要递归遍历时省略限制。'],
        usage: ['用 path、recursive、maxDepth、maxFiles 和 include/exclude 控制范围。'],
        examples: ['查找 pages 目录或 **/*.test.ts 文件候选。'],
      }),
      inputSchema: schema({
        path: { type: 'string' },
        include: { type: 'array', items: { type: 'string' } },
        exclude: { type: 'array', items: { type: 'string' } },
        excludeGitignored: { type: 'boolean' },
        maxFiles: { type: 'number' },
        recursive: { type: 'boolean' },
        maxDepth: { type: 'number' },
      }),
      execute: (input: ObserveInput) => workspace.listFiles(input),
    },
    {
      name: 'velaros_workspace_search',
      description: workspaceInspectDescription({
        description:
          '在文件正文内搜索字面量或正则（ripgrep/适配器）。不能按目录路径名发现文件夹；路径形关键词在别名较多的仓库易空结果。按文件名或文件夹名发现请使用路径列出与过滤接口。',
        suitable: ['需要定位真实出现在文件内容里的字符串、符号片段或正则。'],
        forbidden: ['不要用路径片段当正文查询。', '不要在整仓库运行过宽正则。'],
        usage: ['用 query 搜正文，并用 root/include/exclude/maxResults 收窄候选。'],
        examples: ['搜索 function normalizePath 或某个 import 来源。'],
      }),
      inputSchema: schema(
        {
          query: { type: 'string' },
          root: { type: 'string' },
          include: { type: 'array', items: { type: 'string' } },
          exclude: { type: 'array', items: { type: 'string' } },
          excludeGitignored: { type: 'boolean' },
          maxResults: { type: 'number' },
          regex: { type: 'boolean' },
          caseSensitive: { type: 'boolean' },
          useRipgrep: { type: 'boolean' },
        },
        ['query']
      ),
      execute: (input: SearchInput) => workspace.search(input),
    },
    {
      name: 'velaros_workspace_symbols',
      description: workspaceInspectDescription({
        description: '列出单文件中由适配器抽取的符号列表。',
        suitable: ['需要按函数、类、变量或类型名定位目标。'],
        forbidden: ['不要用它跨文件搜索正文。', '无符号适配器时改用 search/read。'],
        usage: ['传相对 path，根据返回 name/kind/container 继续 resolve_target。'],
        examples: ['列出 src/config.ts 中的 parseConfig 符号。'],
      }),
      inputSchema: schema({ path: { type: 'string' } }, ['path']),
      execute: (input: { path: string }) => workspace.listSymbols(input.path),
    },
    {
      name: 'velaros_workspace_resolve_target',
      description: workspaceInspectDescription({
        description:
          '将用户或模型给出的目标解析为带版本的 targetId；编辑应优先用 targetId 而非裸行号。',
        suitable: ['需要把符号、文本锚点或行范围变成稳定目标。'],
        forbidden: ['不要用它发现文件路径或搜索正文全集。', '不要沿用旧 revision 的 targetId。'],
        usage: ['传 path 和 target；expectedMatches 可要求唯一匹配。'],
        examples: ['用 symbol name="runWithLease" 解析唯一 targetId。'],
      }),
      inputSchema: schema(
        {
          path: { type: 'string' },
          target: { type: 'object' },
          expectedMatches: { type: 'number' },
        },
        ['path']
      ),
      execute: (input) => workspace.resolveTarget(input),
    },
    {
      name: 'velaros_workspace_build_evidence',
      description: workspaceInspectDescription({
        description:
          'Build a compact EvidencePack after list/search/read/resolve_target. Use targetId or path+range with include.currentWindow to capture nearby context, revision, and citation.',
        suitable: ['复杂补丁、综合回答或编辑前需要紧凑且可追溯的证据包。'],
        forbidden: ['不要把它当完整文件读取。', '不要用过宽范围制造低信号 EvidencePack。'],
        usage: ['优先传 targetId；没有 targetId 时传 path+range 和 include.currentWindow。'],
        examples: ['targetId + currentWindow 读取目标前后窗口并生成 EvidencePack。'],
      }),
      inputSchema: schema({
        task: {
          type: 'object',
          properties: {
            goal: { type: 'string' },
            userConstraints: { type: 'array', items: { type: 'string' } },
            successCriteria: { type: 'array', items: { type: 'string' } },
            riskLevel: { type: 'string' },
          },
        },
        target: {
          type: 'object',
          properties: {
            targetId: { type: 'string' },
            path: { type: 'string' },
            baseRevision: { type: 'string' },
            range: {
              type: 'object',
              properties: {
                startLine: { type: 'number' },
                endLine: { type: 'number' },
              },
            },
          },
        },
        include: {
          type: 'object',
          properties: {
            currentWindow: { type: 'boolean' },
            windowLinesBefore: { type: 'number' },
            windowLinesAfter: { type: 'number' },
          },
        },
        editScope: {
          type: 'object',
          properties: {
            allowedFiles: { type: 'array', items: { type: 'string' } },
            forbiddenFiles: { type: 'array', items: { type: 'string' } },
            maxChangedFiles: { type: 'number' },
            maxChangedLines: { type: 'number' },
            allowFullFileRewrite: { type: 'boolean' },
          },
        },
        metadata: { type: 'object' },
      }),
      execute: (input) => workspace.buildEvidencePack(input),
    },
    {
      name: 'velaros_workspace_prepare_edit',
      description:
        '预览编辑事务并返回 diff；不写盘。每个元素形如 { operation: {...} } 或 { targetId, operation: {...} }。如果没有 targetId，文件路径必须写在 operation.path 内；不要把 path 放在 operation 的同级。',
      inputSchema: schema(
        {
          operations: {
            type: 'array',
            items: editOperationSchema,
            examples: [prepareEditExample.operations],
            description:
              'Edit intents. Pathless operations require targetId; otherwise include operation.path inside each operation payload.',
          },
          evidenceId: { type: 'string' },
          baseRevision: { type: 'string' },
        },
        ['operations'],
        { examples: [prepareEditExample] }
      ),
      execute: (input) => workspace.prepareEdit(input),
    },
    {
      name: 'velaros_workspace_amend_edit',
      description:
        '基于已准备事务的暂存 overlay 追加一个或多个局部修补操作，并合并回同一个 transactionId。',
      inputSchema: schema(
        {
          transactionId: { type: 'string' },
          operations: {
            type: 'array',
            items: editOperationSchema,
            description:
              'One or more amendment intents. oldText/anchors should refer to staged transaction content.',
          },
          evidenceId: { type: 'string' },
          metadata: { type: 'object' },
        },
        ['transactionId', 'operations']
      ),
      execute: (input) => workspace.amendEdit(input),
    },
    {
      name: 'velaros_workspace_commit_edit',
      description:
        '一步预览、校验并默认应用编辑事务。校验基于事务暂存后的内容；具体语法或类型能力由已注册插件提供，校验失败不会写盘。Prettier/ESLint 默认作为最终整理检查跳过，显式放入 checks 时才运行。',
      inputSchema: schema(
        {
          operations: {
            type: 'array',
            items: editOperationSchema,
            examples: [prepareEditExample.operations],
            description:
              'Edit intents. Pathless operations require targetId; otherwise include operation.path inside each operation payload.',
          },
          evidenceId: { type: 'string' },
          baseRevision: { type: 'string' },
          autoApply: {
            type: 'boolean',
            description: '校验通过后是否自动应用事务；默认 true。',
          },
          checks: { type: 'array', items: { type: 'string' } },
          postconditions: { type: 'array' },
        },
        ['operations'],
        { examples: [{ ...prepareEditExample, autoApply: true }] }
      ),
      execute: async (input) => {
        const { autoApply = true, checks, postconditions, ...prepareInput } = input
        const { checks: validationChecks, deferredFinalizerChecks } =
          await resolveCommitValidationChecks(workspace, checks)
        const tx = await workspace.prepareEdit(prepareInput)
        const validation = await workspace.validate({
          transactionId: tx.transactionId,
          checks: validationChecks,
          postconditions,
        })
        const prepared = {
          transactionId: tx.transactionId,
          changedFiles: tx.changedFiles,
          changedLines: tx.changedLines,
          risk: tx.risk,
          patchCount: tx.patches.length,
          createdAt: tx.createdAt,
        }
        const baseResult = {
          transactionId: tx.transactionId,
          changedFiles: tx.changedFiles,
          changedLines: tx.changedLines,
          risk: tx.risk,
          prepared,
          validation,
          ...(deferredFinalizerChecks.length > 0
            ? {
                deferredFinalizerChecks,
                finalizerNote:
                  'commit_edit 默认跳过 Prettier/ESLint；这些检查应在最终整理阶段运行，或显式通过 checks 请求。',
              }
            : {}),
        }
        if (!validation.ok) {
          return { ...baseResult, status: 'validation_failed', changed: false, applied: false }
        }
        if (!autoApply) {
          return { ...baseResult, status: 'validated', changed: false, applied: false }
        }
        const apply = await workspace.applyEdit({ transactionId: tx.transactionId })
        return {
          ...baseResult,
          status: 'applied',
          changed: true,
          applied: true,
          apply,
          oldRevisions: apply.oldRevisions,
          newRevisions: apply.newRevisions,
          ...(apply.rebasedFiles ? { rebasedFiles: apply.rebasedFiles } : {}),
          ...(apply.gitTrackedFiles ? { gitTrackedFiles: apply.gitTrackedFiles } : {}),
        }
      },
    },
    {
      name: 'velaros_workspace_apply_edit',
      description: '在 revision 与锁检查通过后提交已准备的事务写入。',
      inputSchema: schema({ transactionId: { type: 'string' } }, ['transactionId']),
      execute: (input) => workspace.applyEdit(input),
    },
    {
      name: 'velaros_workspace_validate',
      description: '对已暂存事务或路径运行注册校验器及适配器校验。',
      inputSchema: schema({
        transactionId: { type: 'string' },
        paths: { type: 'array' },
        postconditions: { type: 'array' },
      }),
      execute: (input) => workspace.validate(input),
    },
    {
      name: 'velaros_workspace_rollback',
      description: '按事务补丁历史回滚一项已应用的事务。',
      inputSchema: schema({ transactionId: { type: 'string' } }, ['transactionId']),
      execute: (input) => workspace.rollback(input),
    },
    {
      name: 'velaros_workspace_diff',
      description: '返回事务的统一 diff 信息。',
      inputSchema: schema({ transactionId: { type: 'string' } }),
      execute: (input) => workspace.diff(input),
    },
    {
      name: 'velaros_workspace_run_batch',
      description: '以有界并发执行一批 read/search/resolve/prepare/apply/validate 任务的 DAG。',
      inputSchema: schema(
        { tasks: { type: 'array' }, concurrency: { type: 'number' }, atomic: { type: 'boolean' } },
        ['tasks']
      ),
      execute: (input) => workspace.runBatch(input),
    },
  ]
}
