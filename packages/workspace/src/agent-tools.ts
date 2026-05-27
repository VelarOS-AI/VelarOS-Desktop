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
  suitable: string[]
  forbidden: string[]
  usage: string[]
  examples: string[]
  notes: string[]
  protocol?: string[]
}

function renderToolDescription(spec: StructuredToolDescriptionSpec): string {
  const section = (title: string, items: string[]) =>
    `${title}：\n${items.map((item) => `- ${item.trim()}`).join('\n')}`

  return [
    `描述：${spec.description.trim()}`,
    section('适合', spec.suitable),
    section('禁止', spec.forbidden),
    ...(spec.protocol?.length ? [section('强制流程', spec.protocol)] : []),
    section('用法', spec.usage),
    section('示例', spec.examples),
    section('注意', spec.notes),
  ].join('\n\n')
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
      description: renderToolDescription({
        description: '返回工作区内核状态摘要。',
        suitable: ['需要查看插件、校验器、锁、目标与事务计数。'],
        forbidden: ['不要用它读取文件内容。', '不要用它判断未注册外部进程状态。'],
        usage: ['无需参数，直接调用。'],
        examples: ['检查当前是否有未完成事务或可用校验器。'],
        notes: ['结果是内核视角的快照，不替代 git status。'],
      }),
      inputSchema: schema({}),
      execute: () => workspace.status(),
    },
    {
      name: 'velaros_workspace_read',
      description: workspaceInspectDescription({
        description:
          '读取已定位文件内容并附带 snapshot.revision。',
        suitable: ['需要读取已定位文件的有界正文窗口。', '编辑前需要取得最新 revision。'],
        forbidden: ['不要用于路径发现或正文搜索。', '不要无界读取整文件。'],
        usage: ['传 path 或 paths，并设置 range、maxBytes 或 maxChars。'],
        examples: ['读取 src/app.ts 前 120 行并保留 snapshot.revision。'],
        notes: ['批量读取会分别返回每个文件的 read 结果。'],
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
          '获取单个路径的轻量元数据。',
        suitable: ['未知文件大小、类型、行数或 revision 时先检查。'],
        forbidden: ['不要用它获取正文。', '不要用它做正文搜索。'],
        usage: ['传相对 path；有 recommendedRead 时作为后续 read 的起点。'],
        examples: ['检查 src/app.ts 的 sizeBytes、lineCount 和 recommendedRead。'],
        notes: ['行数只在成本较低时返回。'],
      }),
      inputSchema: schema({ path: { type: 'string' } }, ['path']),
      execute: (input) => workspace.stat(input),
    },
    {
      name: 'velaros_workspace_list_files',
      description: workspaceInspectDescription({
        description:
          '列目录或按文件名、目录名与 glob 发现路径。',
        suitable: ['需要按文件名、目录名、glob 或扩展名发现路径。'],
        forbidden: ['不要用它搜索文件正文。', '不要递归遍历时省略限制。'],
        usage: ['用 path、recursive、maxDepth、maxFiles 和 include/exclude 控制范围。'],
        examples: ['查找 pages 目录或 **/*.test.ts 文件候选。'],
        notes: ['路径发现优先使用本工具，而不是正文搜索。'],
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
          '在文件正文内搜索字面量或正则。',
        suitable: ['需要定位真实出现在文件内容里的字符串、符号片段或正则。'],
        forbidden: ['不要用路径片段当正文查询。', '不要在整仓库运行过宽正则。'],
        usage: ['用 query 搜正文，并用 root/include/exclude/maxResults 收窄候选。'],
        examples: ['搜索 function normalizePath 或某个 import 来源。'],
        notes: ['按文件名或文件夹名发现路径时使用 list_files。'],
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
        notes: ['返回质量取决于当前语言适配器。'],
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
        notes: ['targetId 绑定 revision，文件变更后应重新解析。'],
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
          '生成紧凑且可追溯的 EvidencePack。',
        suitable: ['复杂补丁、综合回答或编辑前需要紧凑且可追溯的证据包。'],
        forbidden: ['不要把它当完整文件读取。', '不要用过宽范围制造低信号 EvidencePack。'],
        usage: ['优先传 targetId；没有 targetId 时传 path+range 和 include.currentWindow。'],
        examples: ['targetId + currentWindow 读取目标前后窗口并生成 EvidencePack。'],
        notes: ['EvidencePack 应来自已定位的目标或有界范围。'],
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
      description: renderToolDescription({
        description: '准备编辑事务并返回预览 diff。',
        suitable: ['需要先审阅补丁再决定是否写盘。', '需要生成 transactionId 供后续校验或应用。'],
        forbidden: ['不要把它当成实际写盘操作。', '不要在无证据的情况下准备高风险修改。'],
        usage: ['operations 每项使用 { operation } 或 { targetId, operation }。'],
        examples: ['准备一次 replace_text 操作并查看 changedFiles 与 diff。'],
        notes: ['没有 targetId 时，路径必须写在 operation.path。'],
      }),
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
      description: renderToolDescription({
        description: '修补已准备的编辑事务。',
        suitable: ['预览后发现需要追加局部修改。', '需要在同一个 transactionId 内合并补丁。'],
        forbidden: ['不要用于已经应用或回滚的事务。', '不要用旧文件内容作为 staged overlay 的锚点。'],
        usage: ['传 transactionId 与增量 operations。'],
        examples: ['在 prepare_edit 后追加一处 import 调整。'],
        notes: ['oldText 与 anchor 应针对事务暂存后的内容。'],
      }),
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
      description: renderToolDescription({
        description: '一步准备、校验并按需应用编辑事务。',
        suitable: ['需要快速完成低到中风险补丁。', '希望校验失败时自动避免写盘。'],
        forbidden: ['不要用于需要人工审阅大型 diff 的修改。', '不要把格式整理检查误当作默认最终验证。'],
        usage: ['传 operations；autoApply 为 false 时只返回校验结果。'],
        examples: ['提交一个小范围 replace_text，并在校验通过后自动应用。'],
        notes: ['Prettier/ESLint 默认延后，显式放入 checks 时才运行。'],
      }),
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
      description: renderToolDescription({
        description: '应用已准备的编辑事务。',
        suitable: ['已经审阅并确认 prepare_edit 的 diff。'],
        forbidden: ['不要应用未知来源或过期事务。', '不要跳过必要校验直接写盘。'],
        usage: ['传 prepare_edit 返回的 transactionId。'],
        examples: ['将 tx_123 的预览补丁写入磁盘。'],
        notes: ['会执行 revision 与锁检查。'],
      }),
      inputSchema: schema({ transactionId: { type: 'string' } }, ['transactionId']),
      execute: (input) => workspace.applyEdit(input),
    },
    {
      name: 'velaros_workspace_validate',
      description: renderToolDescription({
        description: '运行工作区注册校验。',
        suitable: ['需要验证暂存事务或指定路径。'],
        forbidden: ['不要把未注册的外部命令名称当作内置校验器。', '不要把通过校验等同于完整测试套件通过。'],
        usage: ['传 transactionId、paths 或 postconditions。'],
        examples: ['校验 tx_123 的语法检查与后置条件。'],
        notes: ['可用校验器来自当前 workspace status。'],
      }),
      inputSchema: schema({
        transactionId: { type: 'string' },
        paths: { type: 'array' },
        postconditions: { type: 'array' },
      }),
      execute: (input) => workspace.validate(input),
    },
    {
      name: 'velaros_workspace_rollback',
      description: renderToolDescription({
        description: '回滚已应用的编辑事务。',
        suitable: ['需要撤销先前 apply_edit 或 commit_edit 写入的补丁。'],
        forbidden: ['不要用于尚未应用的事务。', '不要假设它能还原事务之后的人工改动。'],
        usage: ['传已应用事务的 transactionId。'],
        examples: ['回滚 tx_123 对磁盘造成的修改。'],
        notes: ['基于事务补丁历史生成逆向修改。'],
      }),
      inputSchema: schema({ transactionId: { type: 'string' } }, ['transactionId']),
      execute: (input) => workspace.rollback(input),
    },
    {
      name: 'velaros_workspace_diff',
      description: renderToolDescription({
        description: '查看事务的统一 diff。',
        suitable: ['需要审阅准备中或已记录事务的补丁内容。'],
        forbidden: ['不要用它读取完整文件。', '不要把 diff 当作最新磁盘快照。'],
        usage: ['传 transactionId；省略时按内核实现返回可用 diff 信息。'],
        examples: ['查看 tx_123 的统一 diff。'],
        notes: ['diff 反映事务记录，不保证覆盖后续外部改动。'],
      }),
      inputSchema: schema({ transactionId: { type: 'string' } }),
      execute: (input) => workspace.diff(input),
    },
    {
      name: 'velaros_workspace_run_batch',
      description: renderToolDescription({
        description: '以有界并发执行工作区任务批次。',
        suitable: ['需要批量读取、搜索、解析、准备、应用或校验。'],
        forbidden: ['不要把互相依赖的任务省略 dependsOn。', '不要用过高并发压测工作区。'],
        usage: ['传 tasks，并用 concurrency、dependsOn、atomic 控制执行。'],
        examples: ['并发读取多个文件后再执行一个依赖它们的 validate 任务。'],
        notes: ['任务图按 DAG 依赖执行。'],
      }),
      inputSchema: schema(
        { tasks: { type: 'array' }, concurrency: { type: 'number' }, atomic: { type: 'boolean' } },
        ['tasks']
      ),
      execute: (input) => workspace.runBatch(input),
    },
  ]
}
