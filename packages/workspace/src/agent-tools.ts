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
      description:
        '读取磁盘文件内容并附带 snapshot.revision 供稳定编辑。单文件用 path，批量用 paths；必须设置 range.maxBytes/maxChars 等上界。',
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
      name: 'velaros_workspace_list_files',
      description:
        '在工作区根下列目录或按文件名/glob 发现路径。查找 pages/、路由等目录时请配合过滤与 maxDepth；不要用正文搜索代替路径发现。',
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
      description:
        '在文件正文内搜索字面量或正则（ripgrep/适配器）。不能按目录路径名发现文件夹；路径形关键词在别名较多的仓库易空结果。按文件名或文件夹名发现请使用路径列出与过滤接口。',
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
      description: '列出单文件中由适配器抽取的符号列表。',
      inputSchema: schema({ path: { type: 'string' } }, ['path']),
      execute: (input: { path: string }) => workspace.listSymbols(input.path),
    },
    {
      name: 'velaros_workspace_resolve_target',
      description:
        '将用户或模型给出的目标解析为带版本的 targetId；编辑应优先用 targetId 而非裸行号。',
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
      description: '从已解析目标构建紧凑、带版本的 EvidencePack；外部上下文系统可替换或增强。',
      inputSchema: schema({
        task: { type: 'object' },
        target: { type: 'object' },
        include: { type: 'object' },
        editScope: { type: 'object' },
      }),
      execute: (input) => workspace.buildEvidencePack(input),
    },
    {
      name: 'velaros_workspace_prepare_edit',
      description:
        '准备编辑事务并返回 diff；不写盘。每个元素形如 { operation: {...} } 或 { targetId, operation: {...} }。如果没有 targetId，文件路径必须写在 operation.path 内；不要把 path 放在 operation 的同级。',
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
