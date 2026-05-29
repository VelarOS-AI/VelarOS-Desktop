import { z } from 'zod'

import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import { isNumber } from '@velaros/core/typeGuards'
import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'

import {
  type AgentToolSpec,
  executeWorkspaceCommitEdit,
  executeWorkspaceRead,
  executeWorkspaceRunBatch,
} from './agent-tools.js'
import { WorkspaceConcepts as C } from './tool-concepts.js'
import { buildToolDescription } from './tool-factory.js'
import {
  baseRevisionGuardParam,
  batchTaskSchema,
  editOperationsSchema,
  evidenceIdParam,
  globPatternItemSchema,
  postconditionSchema,
  rangeSchema,
  readRangeSchema,
  stagedEditOperationsSchema,
  targetHintSchema,
  taskConstraintItemSchema,
  taskSuccessCriterionItemSchema,
  validationCheckIdSchema,
  workspacePathItemSchema,
} from './tool-schemas.js'

/** 面向 Agent/MCP 暴露的 workspace 工具定义；描述文本统一面向模型阅读。 */
const WorkspaceAgentToolSpecs: AgentToolSpec[] = [
  {
    name: wsTool.status,
    description: buildToolDescription(wsTool.status, {
      role: 'inspect',
      summary: '返回工作区内核状态摘要。',
      suitable: ['需要查看插件、校验器、锁、目标与事务计数。'],
      forbidden: ['不要用它读取文件内容。', '不要用它判断未注册外部进程状态。'],
      usage: ['无需参数，直接调用。'],
      examples: [{}],
      notes: ['结果是内核视角的快照，不替代 git status。'],
    }),
    schema: z.object({}),
    execute: (workspace) => workspace.status(),
  },
  {
    name: wsTool.read,
    description: buildToolDescription(wsTool.read, {
      role: 'inspect',
      summary: '读取已定位文件内容并附带 snapshot.revision。',
      suitable: ['需要读取已定位文件的有界正文窗口。', '编辑前需要取得最新 revision。'],
      forbidden: ['不要用于路径发现或正文搜索。', '不要默认无界读取整文件。'],
      usage: [C.boundedRead, '单文件读取也使用 paths: ["..."]。'],
      examples: [{ paths: ['src/app.ts'], range: { startLine: 1, endLine: 120 }, maxBytes: 40000 }],
      notes: ['结果统一返回 { count, files }，files 内每项是单文件 read 结果。', C.revisionGuard],
    }),
    schema: z.strictObject({
      paths: z.array(workspacePathItemSchema).min(1).max(20).describe(
        parameterDescription({
          description: '要读取的工作区相对路径列表。',
          usage: ['即使只读取一个文件，也传单元素数组。每个路径都会独立读取并返回 snapshot。'],
        })
      ),
      range: readRangeSchema.optional().describe(
        parameterDescription({
          description: '有界读取窗口。',
          notes: ['常用 startLine/endLine 限制行范围，避免无界读取整文件。'],
        })
      ),
      baseRevisions: z.record(z.string(), z.string()).optional().describe(
        parameterDescription({
          description: '调用方期望读取的文件 revision 映射。',
          usage: ['键是 paths 中的工作区相对路径，值是该路径期望的 revision。'],
        })
      ),
      maxBytes: z.number().int().positive().max(5 * 1024 * 1024).optional().describe(
        parameterDescription({
          description: '读取结果允许返回的最大字节数。',
          usage: ['大文件读取时用它控制内存和上下文占用。'],
        })
      ),
      maxChars: z.number().int().positive().max(500_000).optional().describe(
        parameterDescription({
          description: '读取结果允许返回的最大字符数。',
          usage: ['需要按字符预算限制内容时传入。'],
        })
      ),
      allowUnbounded: z.boolean().optional().describe(
        parameterDescription({
          description: '是否显式允许无界读取。',
          usage: ['只有确认文件足够小或调用方能承受完整内容时才传 true；默认必须提供 range、maxBytes 或 maxChars。'],
        })
      ),
      trust: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '调用方传入的信任上下文标签。',
          notes: ['用于保留上游对输入来源或安全级别的标记。'],
        })
      ),
    }).superRefine((value, ctx) => {
      const endLine = value.range?.endLine
      if (isNumber(value.range?.startLine) && isNumber(endLine) && value.range.startLine > endLine) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['range', 'endLine'],
          message: 'range.startLine 不能大于 range.endLine',
        })
      }
      const hasBound =
        isNumber(endLine) ||
        isNumber(value.maxBytes) ||
        isNumber(value.maxChars)
      if (!hasBound && !value.allowUnbounded) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['allowUnbounded'],
          message: '无界读取必须显式传 allowUnbounded:true',
        })
      }
      for (const path of Object.keys(value.baseRevisions ?? {})) {
        if (!value.paths.includes(path)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['baseRevisions', path],
            message: 'baseRevisions 只能包含 paths 中的路径',
          })
        }
      }
    }),
    execute: executeWorkspaceRead,
  },
  {
    name: wsTool.stat,
    description: buildToolDescription(wsTool.stat, {
      role: 'inspect',
      summary: '获取单个路径的轻量元数据。',
      suitable: ['未知文件大小、类型、行数或 revision 时先检查。'],
      forbidden: ['不要用它获取正文。', '不要用它做正文搜索。'],
      usage: ['传相对 path；有 recommendedRead 时作为后续 read 的起点。'],
      examples: [{ path: 'src/app.ts' }],
      notes: ['行数只在成本较低时返回。'],
    }),
    schema: z.object({
      path: z.string().describe(
        parameterDescription({
          description: '要检查元数据的工作区相对路径。',
          usage: ['用于文件、目录、缺失路径或二进制文件的轻量探测。'],
        })
      ),
    }),
    execute: (workspace, input) => workspace.stat(input),
  },
  {
    name: wsTool.listFiles,
    description: buildToolDescription(wsTool.listFiles, {
      role: 'inspect',
      summary: '列目录或按文件名、目录名与 glob 发现路径。',
      suitable: ['需要按文件名、目录名、glob 或扩展名发现路径。'],
      forbidden: ['不要用它搜索文件正文。', '不要递归遍历时省略限制。'],
      usage: ['用 path、recursive、maxDepth、maxFiles 和 include/exclude 控制范围。'],
      examples: [{ path: 'src', include: ['**/*.test.ts'], recursive: true, maxDepth: 4, maxFiles: 50 }],
      notes: [C.pathDiscovery],
    }),
    schema: z.object({
      path: z.string().optional().describe(
        parameterDescription({
          description: '开始列举的工作区相对目录或路径。',
          notes: ['省略时从工作区根目录开始。'],
        })
      ),
      include: z.array(globPatternItemSchema).optional().describe(
        parameterDescription({
          description: '用于保留候选路径的 glob 列表。',
          usage: ['例如 **/*.ts 或 packages/workspace/**。'],
        })
      ),
      exclude: z.array(globPatternItemSchema).optional().describe(
        parameterDescription({
          description: '用于排除候选路径的 glob 列表。',
          usage: ['例如 dist/**、node_modules/** 或 **/*.map。'],
        })
      ),
      excludeGitignored: z.boolean().optional().describe(
        parameterDescription({
          description: '是否排除 gitignore 命中的路径。',
          notes: ['默认行为由 workspace 实现决定。'],
        })
      ),
      maxFiles: z.number().optional().describe(
        parameterDescription({
          description: '最多返回的路径数量。',
          usage: ['递归或宽 glob 查询时设置上限。'],
        })
      ),
      recursive: z.boolean().optional().describe(
        parameterDescription({
          description: '是否递归列举子目录。',
          notes: ['递归查询通常应同时设置 maxDepth 或 maxFiles。'],
        })
      ),
      maxDepth: z.number().optional().describe(
        parameterDescription({
          description: '递归列举时允许进入的最大目录深度。',
          usage: ['与 recursive 搭配控制扫描范围。'],
        })
      ),
    }),
    execute: (workspace, input) => workspace.listFiles(input),
  },
  {
    name: wsTool.search,
    description: buildToolDescription(wsTool.search, {
      role: 'inspect',
      summary: '在文件正文内搜索字面量或正则。',
      suitable: ['需要定位真实出现在文件内容里的字符串、符号片段或正则。'],
      forbidden: ['不要用路径片段当正文查询。', '不要在整仓库运行过宽正则。'],
      usage: ['用 query 搜正文，并用 root/include/exclude/maxResults 收窄候选。'],
      examples: [{ query: 'function normalizePath', root: 'src', include: ['**/*.ts'], maxResults: 20 }],
      notes: [C.pathDiscovery],
    }),
    schema: z.object({
      query: z.string().describe(
        parameterDescription({
          description: '要在文件正文中搜索的字符串或正则表达式。',
          notes: ['按路径名发现文件时使用路径发现工具。'],
        })
      ),
      root: z.string().optional().describe(
        parameterDescription({
          description: '限制正文搜索范围的工作区相对根目录。',
          notes: ['省略时由 workspace 实现决定搜索根。'],
        })
      ),
      include: z.array(globPatternItemSchema).optional().describe(
        parameterDescription({
          description: '正文搜索时保留候选文件的 glob 列表。',
          usage: ['例如 **/*.ts 或 packages/workspace/src/**。'],
        })
      ),
      exclude: z.array(globPatternItemSchema).optional().describe(
        parameterDescription({
          description: '正文搜索时排除候选文件的 glob 列表。',
          usage: ['例如 dist/**、node_modules/** 或 **/*.snap。'],
        })
      ),
      excludeGitignored: z.boolean().optional().describe(
        parameterDescription({
          description: '是否排除 gitignore 命中的文件。',
          notes: ['默认行为由 workspace 实现决定。'],
        })
      ),
      maxResults: z.number().optional().describe(
        parameterDescription({
          description: '最多返回的正文命中数量。',
          usage: ['宽查询或正则查询时设置上限。'],
        })
      ),
      regex: z.boolean().optional().describe(
        parameterDescription({
          description: '是否将 query 解释为正则表达式。',
          notes: ['省略或 false 时按字面量搜索。'],
        })
      ),
      caseSensitive: z.boolean().optional().describe(
        parameterDescription({
          description: '搜索是否区分大小写。',
          notes: ['省略时由搜索实现选择默认行为。'],
        })
      ),
      useRipgrep: z.boolean().optional().describe(
        parameterDescription({
          description: '是否优先使用 ripgrep 执行正文搜索。',
          notes: ['用于大仓库时通常更快。'],
        })
      ),
    }),
    execute: (workspace, input) => workspace.search(input),
  },
  {
    name: wsTool.symbols,
    description: buildToolDescription(wsTool.symbols, {
      role: 'inspect',
      summary: '列出单文件中由适配器抽取的符号列表。',
      suitable: ['需要按函数、类、变量或类型名定位目标。'],
      forbidden: ['不要用它跨文件搜索正文。', '无符号适配器时改用正文搜索或有界读取。'],
      usage: ['传相对 path，根据返回 name/kind/container 继续解析稳定目标。'],
      examples: [{ path: 'src/config.ts' }],
      notes: ['返回质量取决于当前语言适配器。'],
    }),
    schema: z.object({
      path: z.string().describe(
        parameterDescription({
          description: '要抽取符号的单个工作区相对文件路径。',
          notes: ['跨文件正文定位请使用 search。'],
        })
      ),
    }),
    execute: (workspace, input: { path: string }) => workspace.listSymbols(input.path),
  },
  {
    name: wsTool.resolveTarget,
    description: buildToolDescription(wsTool.resolveTarget, {
      role: 'inspect',
      summary:
        '将用户或模型给出的目标解析为带版本的 targetId；编辑应优先用 targetId 而非裸行号。',
      suitable: ['需要把符号、文本锚点或行范围变成稳定目标。'],
      forbidden: ['不要用它发现文件路径或搜索正文全集。', '不要沿用旧 revision 的 targetId。'],
      usage: ['传 path 和 target；expectedMatches 可要求唯一匹配。'],
      examples: [{ path: 'src/workspace.ts', target: { symbol: { name: 'runWithLease' } }, expectedMatches: 1 }],
      notes: [C.targetIdBindsRevision],
    }),
    schema: z.object({
      path: z.string().describe(
        parameterDescription({
          description: '要解析目标的工作区相对文件路径。',
          usage: ['通常先由路径发现或正文搜索定位该文件。'],
        })
      ),
      target: targetHintSchema.optional(),
      baseRevision: z.string().optional().describe(
        parameterDescription({
          description: '调用方观察到的文件 revision。',
        })
      ),
      expectedMatches: z.number().optional().describe(
        parameterDescription({
          description: '期望解析出的匹配数量。',
          usage: ['需要唯一 targetId 时传 1。'],
        })
      ),
      trust: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '目标提示的信任来源标签。',
        })
      ),
    }),
    execute: (workspace, input) => workspace.resolveTarget(input),
  },
  {
    name: wsTool.buildEvidence,
    description: buildToolDescription(wsTool.buildEvidence, {
      role: 'inspect',
      summary: '生成紧凑且可追溯的 EvidencePack。',
      suitable: ['复杂补丁、综合回答或编辑前需要紧凑且可追溯的证据包。'],
      forbidden: ['不要把它当完整文件读取。', '不要用过宽范围制造低信号 EvidencePack。'],
      protocol: [
        '路径发现或正文搜索 -> 轻量元数据或有界读取 -> 目标解析 -> evidence 构建。',
        '路径发现和正文搜索只负责定位候选；元数据检查只取轻量信息；读取必须按 range、maxBytes 或 maxChars 有界。',
        '目标解析产生带 revision 的 targetId；evidence 构建产生目标附近上下文、revision、citation 与 EvidencePack。',
        '证据不足、低置信或互相矛盾时，改写 query、收窄 filter 或读取相邻 bounded range 后再回答或编辑。',
      ],
      usage: ['优先传 targetId；没有 targetId 时传 path+range 和 include.currentWindow。'],
      examples: [{ target: { targetId: 'target_123' }, include: { currentWindow: true, windowLinesBefore: 8, windowLinesAfter: 8 } }],
      notes: ['EvidencePack 应来自已定位的目标或有界范围。'],
    }),
    schema: z.object({
      task: z
        .object({
          goal: z.string().optional().describe(
            parameterDescription({
              description: '本次任务目标。',
            })
          ),
          userConstraints: z.array(taskConstraintItemSchema).optional().describe(
            parameterDescription({
              description: '用户明确给出的限制条件。',
            })
          ),
          successCriteria: z.array(taskSuccessCriterionItemSchema).optional().describe(
            parameterDescription({
              description: '判断任务完成的标准。',
            })
          ),
          riskLevel: z.enum(['low', 'medium', 'high']).optional().describe(
            parameterDescription({
              description: '任务风险等级。',
            })
          ),
        })
        .optional()
        .describe(
          parameterDescription({
            description: '随 evidence 记录的任务摘要。',
          })
        ),
      target: z
        .object({
          targetId: z.string().optional().describe(
            parameterDescription({
              description: '目标解析阶段返回的目标 id。',
            })
          ),
          path: z.string().optional().describe(
            parameterDescription({
              description: '没有 targetId 时使用的工作区相对文件路径。',
            })
          ),
          baseRevision: z.string().optional().describe(
            parameterDescription({
              description: '目标对应的文件 revision。',
            })
          ),
          range: rangeSchema.optional().describe(
            parameterDescription({
              description: '没有 targetId 时使用的目标行列范围。',
            })
          ),
        })
        .optional()
        .describe(
          parameterDescription({
            description: '要构建 evidence 的目标。',
          })
        ),
      include: z
        .object({
          currentWindow: z.boolean().optional().describe(
            parameterDescription({
              description: '是否包含目标附近的当前文本窗口。',
            })
          ),
          windowLinesBefore: z.number().optional().describe(
            parameterDescription({
              description: '当前窗口中目标之前包含的行数。',
            })
          ),
          windowLinesAfter: z.number().optional().describe(
            parameterDescription({
              description: '当前窗口中目标之后包含的行数。',
            })
          ),
        })
        .optional()
        .describe(
          parameterDescription({
            description: 'EvidencePack 要包含的上下文内容。',
          })
        ),
          editScope: z
        .object({
          allowedFiles: z.array(workspacePathItemSchema).optional().describe(
            parameterDescription({
              description: '允许编辑的文件路径列表。',
            })
          ),
          forbiddenFiles: z.array(workspacePathItemSchema).optional().describe(
            parameterDescription({
              description: '禁止编辑的文件路径列表。',
            })
          ),
          maxChangedFiles: z.number().optional().describe(
            parameterDescription({
              description: '允许修改的最大文件数。',
            })
          ),
          maxChangedLines: z.number().optional().describe(
            parameterDescription({
              description: '允许修改的最大行数。',
            })
          ),
          allowFullFileRewrite: z.boolean().optional().describe(
            parameterDescription({
              description: '是否允许整文件级重写。',
            })
          ),
        })
        .optional()
        .describe(
          parameterDescription({
            description: '随 evidence 记录的编辑范围提示；默认 core 不把它单独作为写盘前强制校验。',
          })
        ),
      metadata: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '调用方附加的 evidence 元数据。',
        })
      ),
    }),
    execute: (workspace, input) => workspace.buildEvidencePack(input),
  },
  {
    name: wsTool.prepareEdit,
    description: buildToolDescription(wsTool.prepareEdit, {
      role: 'edit',
      summary: '准备编辑事务并返回预览 diff。',
      suitable: ['需要先审阅补丁再决定是否写盘。', '需要生成 transactionId 供后续校验或应用。'],
      forbidden: ['不要把它当成实际写盘操作。', '不要在无证据的情况下准备高风险修改。'],
      usage: ['operations 每项使用 { operation } 或 { targetId, operation }。'],
      examples: [{ operations: [{ operation: { type: 'replace_text', path: 'src/auth.ts', oldText: 'return false', newText: 'return true' } }] }],
      notes: [C.pathInOperation, C.preferTargetId],
    }),
    schema: z.object({
      operations: editOperationsSchema,
      evidenceId: evidenceIdParam(),
      baseRevision: baseRevisionGuardParam(),
      metadata: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '调用方附加到事务的元数据。',
        })
      ),
    }),
    execute: (workspace, input) => workspace.prepareEdit(input),
  },
  {
    name: wsTool.amendEdit,
    description: buildToolDescription(wsTool.amendEdit, {
      role: 'edit',
      summary: '修补已准备的编辑事务。',
      suitable: ['预览后发现需要追加局部修改。', '需要在同一个 transactionId 内合并补丁。'],
      forbidden: ['不要用于已经应用或回滚的事务。', '不要用旧文件内容作为 staged overlay 的锚点。'],
      usage: ['传 transactionId 与增量 operations。'],
      examples: [{ transactionId: 'tx_123', operations: [{ operation: { type: 'add_import', path: 'src/app.ts', importStatement: "import { foo } from './foo'" } }] }],
      notes: ['oldText 与 anchor 应针对事务暂存后的内容。'],
    }),
    schema: z.object({
      transactionId: z.string().describe(
        parameterDescription({
          description: '要修补的已准备事务 id。',
        })
      ),
      operations: stagedEditOperationsSchema,
      evidenceId: evidenceIdParam(),
      metadata: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '调用方附加到修补事务的元数据。',
        })
      ),
    }),
    execute: (workspace, input) => workspace.amendEdit(input),
  },
  {
    name: wsTool.commitEdit,
    description: buildToolDescription(wsTool.commitEdit, {
      role: 'edit',
      summary: '一步准备、校验并按需应用编辑事务。',
      suitable: ['需要快速完成低到中风险补丁。', '希望校验失败时自动避免写盘。'],
      forbidden: [
        '不要用于需要人工审阅大型 diff 的修改。',
        '不要把格式整理检查误当作默认最终验证。',
      ],
      usage: ['传 operations；autoApply 为 false 时只返回校验结果。', C.editLifecycle],
      examples: [{ operations: [{ operation: { type: 'replace_text', path: 'src/auth.ts', oldText: 'return false', newText: 'return true' } }], postconditions: [{ type: 'must_contain', value: 'return true' }] }],
      notes: ['Prettier/ESLint 默认延后，显式放入 checks 时才运行。', C.postconditionDefault],
    }),
    schema: z.object({
      operations: editOperationsSchema,
      evidenceId: evidenceIdParam(),
      baseRevision: baseRevisionGuardParam(),
      autoApply: z.boolean().optional().describe(
        parameterDescription({
          description: '校验通过后是否自动应用事务。',
          notes: ['默认 true；传 false 时只返回准备和校验结果。'],
        })
      ),
      checks: z.array(validationCheckIdSchema).optional().describe(
        parameterDescription({
          description: '要运行的 workspace 校验器 id 列表。',
          notes: ['省略时使用 workspace 当前注册的默认校验器，Prettier/ESLint 默认延后。'],
        })
      ),
      postconditions: z.array(postconditionSchema).optional().describe(
        parameterDescription({
          description: '事务准备后要验证的后置条件列表。',
        })
      ),
      metadata: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '调用方附加到事务的元数据。',
        })
      ),
    }),
    execute: executeWorkspaceCommitEdit,
  },
  {
    name: wsTool.applyEdit,
    description: buildToolDescription(wsTool.applyEdit, {
      role: 'edit',
      summary: '应用已准备的编辑事务。',
      suitable: ['已经审阅并确认准备事务的 diff。'],
      forbidden: ['不要应用未知来源或过期事务。', '不要跳过必要校验直接写盘。'],
      usage: ['传已准备事务的 transactionId。'],
      examples: [{ transactionId: 'tx_123' }],
      notes: ['会执行 revision 与锁检查。'],
    }),
    schema: z.object({
      transactionId: z.string().describe(
        parameterDescription({
          description: '准备或修补编辑后返回的事务 id。',
        })
      ),
    }),
    execute: (workspace, input) => workspace.applyEdit(input),
  },
  {
    name: wsTool.validate,
    description: buildToolDescription(wsTool.validate, {
      role: 'edit',
      summary: '运行工作区注册校验。',
      suitable: ['需要验证暂存事务或指定路径。'],
      forbidden: [
        '不要把未注册的外部命令名称当作内置校验器。',
        '不要把通过校验等同于完整测试套件通过。',
      ],
      usage: ['传 transactionId、paths 或 postconditions。'],
      examples: [{ transactionId: 'tx_123', checks: ['core.postcondition'], postconditions: [{ type: 'must_contain', value: 'return true' }] }],
      notes: [C.validatorsFromStatus],
    }),
    schema: z.object({
      transactionId: z.string().optional().describe(
        parameterDescription({
          description: '要校验的事务 id。',
        })
      ),
      paths: z.array(workspacePathItemSchema).optional().describe(
        parameterDescription({
          description: '要校验的工作区相对文件路径列表。',
        })
      ),
      checks: z.array(validationCheckIdSchema).optional().describe(
        parameterDescription({
          description: '要运行的 workspace 校验器 id 列表。',
        })
      ),
      postconditions: z.array(postconditionSchema).optional().describe(
        parameterDescription({
          description: '要验证的后置条件列表。',
        })
      ),
    }),
    execute: (workspace, input) => workspace.validate(input),
  },
  {
    name: wsTool.rollback,
    description: buildToolDescription(wsTool.rollback, {
      role: 'edit',
      summary: '回滚已应用的编辑事务。',
      suitable: ['需要撤销先前已应用或已直接提交写入的补丁。'],
      forbidden: ['不要用于尚未应用的事务。', '不要假设它能还原事务之后的人工改动。'],
      usage: ['传已应用事务的 transactionId。'],
      examples: [{ transactionId: 'tx_123' }],
      notes: ['基于事务补丁历史生成逆向修改。'],
    }),
    schema: z.object({
      transactionId: z.string().describe(
        parameterDescription({
          description: '已应用事务的 id。',
        })
      ),
    }),
    execute: (workspace, input) => workspace.rollback(input),
  },
  {
    name: wsTool.diff,
    description: buildToolDescription(wsTool.diff, {
      role: 'inspect',
      summary: '查看事务的统一 diff。',
      suitable: ['需要审阅准备中或已记录事务的补丁内容。'],
      forbidden: ['不要用它读取完整文件。', '不要把 diff 当作最新磁盘快照。'],
      usage: ['传 transactionId；省略时按内核实现返回可用 diff 信息。'],
      examples: [{ transactionId: 'tx_123' }],
      notes: ['diff 反映事务记录，不保证覆盖后续外部改动。'],
    }),
    schema: z.object({
      transactionId: z.string().optional().describe(
        parameterDescription({
          description: '要查看 diff 的事务 id。',
          notes: ['省略时按 workspace 实现返回可用 diff 信息。'],
        })
      ),
    }),
    execute: (workspace, input) => workspace.diff(input),
  },
  {
    name: wsTool.runBatch,
    description: buildToolDescription(wsTool.runBatch, {
      role: 'execute',
      summary: '以有界并发执行工作区任务批次。',
      suitable: ['需要批量读取、搜索、解析、准备、应用或校验。'],
      forbidden: ['不要把互相依赖的任务省略 dependsOn。', '不要用过高并发压测工作区。'],
      usage: ['传 tasks，并用 concurrency、dependsOn、atomic 控制执行。'],
      examples: [{ tasks: [{ id: 'read-a', op: { kind: 'read', input: { paths: ['src/a.ts'], maxBytes: 20000 } } }, { id: 'validate-a', dependsOn: ['read-a'], op: { kind: 'validate', input: { paths: ['src/a.ts'] } } }], concurrency: 2 }],
      notes: ['任务图按 DAG 依赖执行。'],
    }),
    schema: z.strictObject({
      tasks: z.array(batchTaskSchema).min(1).describe(
        parameterDescription({
          description: '要执行的任务列表。',
        })
      ),
      concurrency: z.number().int().positive().optional().describe(
        parameterDescription({
          description: '批处理并发上限。',
        })
      ),
      stopOnError: z.boolean().optional().describe(
        parameterDescription({
          description: '任务失败后是否停止继续调度后续任务。',
        })
      ),
      atomic: z.boolean().optional().describe(
        parameterDescription({
          description: '批处理失败时是否回滚本批次已应用的事务。',
        })
      ),
      mode: z.enum(['dag', 'prepare-then-apply']).optional().describe(
        parameterDescription({
          description: '批处理执行模式。',
          values: ['dag：依赖满足后立即执行。', 'prepare-then-apply：先准备补丁，冲突检查通过后再应用。'],
        })
      ),
      conflictCheck: z.boolean().optional().describe(
        parameterDescription({
          description: 'prepare-then-apply 模式下是否检查准备事务之间的冲突。',
        })
      ),
    }),
    execute: executeWorkspaceRunBatch,
  },
]

export { WorkspaceAgentToolSpecs }
