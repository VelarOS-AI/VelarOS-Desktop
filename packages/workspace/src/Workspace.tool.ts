import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import { z } from 'zod'

import {
  executeWorkspaceCommitEdit,
  executeWorkspaceRead,
  type AgentToolSpec,
} from './agent-tools.js'
const rangeSchema = z.object({
  startLine: z.number().optional().describe(
    parameterDescription({
      description: '窗口起始行，按 1-based 行号计算。',
    })
  ),
  endLine: z.number().optional().describe(
    parameterDescription({
      description: '窗口结束行，按 1-based 行号计算。',
    })
  ),
  startColumn: z.number().optional().describe(
    parameterDescription({
      description: '起始行上的 1-based UTF-16 列号。',
    })
  ),
  endColumn: z.number().optional().describe(
    parameterDescription({
      description: '结束行上的 1-based UTF-16 列号。',
    })
  ),
  startOffset: z.number().optional().describe(
    parameterDescription({
      description: '窗口起始的字符串 offset。',
    })
  ),
  endOffset: z.number().optional().describe(
    parameterDescription({
      description: '窗口结束的字符串 offset。',
    })
  ),
})
const editConstraintsSchema = z.object({
  maxChangedLines: z.number().optional().describe(
    parameterDescription({
      description: '单个编辑 intent 的变更行数约束提示；默认 core 只执行事务级上限，插件可选择更细粒度执行。',
    })
  ),
  allowFullFileRewrite: z.boolean().optional().describe(
    parameterDescription({
      description: '是否允许整文件级重写的约束提示；默认 core 依赖策略和具体 patch 策略处理。',
    })
  ),
  expectedMatches: z.number().optional().describe(
    parameterDescription({
      description: '锚点或目标片段期望匹配的次数。',
    })
  ),
  onlyModifyTarget: z.boolean().optional().describe(
    parameterDescription({
      description: '是否限制补丁只修改已解析目标范围的约束提示；默认 core 不单独执行该字段。',
    })
  ),
}).describe(
  parameterDescription({
    description: '单个编辑 intent 的约束。',
  })
)
const operationRequiredPathSchema = z.string().describe(
  parameterDescription({
    description: '工作区相对文件路径。',
  })
)
const operationOptionalPathSchema = z.string().optional().describe(
  parameterDescription({
    description: '工作区相对文件路径；未提供 targetId 时通常必填。',
  })
)
const workspacePathItemSchema = z.string().describe(
  parameterDescription({
    description: '单个工作区相对路径。',
  })
)
const globPatternItemSchema = z.string().describe(
  parameterDescription({
    description: '单个 glob 匹配模式。',
  })
)
const textAnchorRequirementSchema = z.string().describe(
  parameterDescription({
    description: '匹配窗口内必须出现的文本片段。',
  })
)
const importNamedBindingSchema = z.string().describe(
  parameterDescription({
    description: '单个 named import 名称。',
  })
)
const validationCheckIdSchema = z.string().describe(
  parameterDescription({
    description: '单个 workspace 校验器 id。',
  })
)
const taskConstraintItemSchema = z.string().describe(
  parameterDescription({
    description: '单条用户限制条件。',
  })
)
const taskSuccessCriterionItemSchema = z.string().describe(
  parameterDescription({
    description: '单条任务完成标准。',
  })
)
const batchDependencyIdSchema = z.string().describe(
  parameterDescription({
    description: '当前批处理任务依赖的任务 id。',
  })
)
const sheetNameItemSchema = z.string().describe(
  parameterDescription({
    description: '单个工作表名称。',
  })
)
const cellRangeItemSchema = z.string().describe(
  parameterDescription({
    description: '单个单元格范围，例如 A1:C10。',
  })
)
const changedLineLimitNumberSchema = z.number().describe(
  parameterDescription({
    description: '允许修改的最大行数。',
  })
)
const changedLineLimitStringSchema = z.string().describe(
  parameterDescription({
    description: '可解析为数字的最大行数。',
  })
)
const symbolSelectorSchema = z.object({
  kind: z.string().optional().describe(
    parameterDescription({
      description: '符号类型，例如 function、class、method；省略时只按名称匹配。',
    })
  ),
  name: z.string().describe(
    parameterDescription({
      description: '符号名称。',
    })
  ),
  container: z.string().optional().describe(
    parameterDescription({
      description: '符号所在容器名称，用于区分同名成员。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JS/TS 符号选择器；优先使用已解析 targetId，只有无法提前解析 target 时再传 symbol。',
  })
)
const insertPositionSchema = z.enum(['before', 'after']).describe(
  parameterDescription({
    description: '插入位置：before 表示目标之前，after 表示目标之后。',
  })
)
const jsonPatchItemSchema = z.object({
  op: z.enum(['add', 'remove', 'replace']).describe(
    parameterDescription({
      description: 'JSON patch 操作。',
    })
  ),
  path: z.string().describe(
    parameterDescription({
      description: 'JSON Pointer 路径，例如 /enabled 或 /items/0/name。',
    })
  ),
  value: z.unknown().optional().describe(
    parameterDescription({
      description: 'add 或 replace 写入的值；remove 时通常省略。',
    })
  ),
}).describe(
  parameterDescription({
    description: '单条 JSON patch。',
  })
)
const replaceTextOperationSchema = z.looseObject({
  type: z.literal('replace_text').describe(
    parameterDescription({
      description: '替换文本。',
    })
  ),
  path: operationOptionalPathSchema,
  oldText: z.string().optional().describe(
    parameterDescription({
      description: '要替换的精确旧文本；除非 constraints.expectedMatches 另有指定，否则应唯一匹配。',
      notes: ['省略 oldText 时必须通过 targetId 提供目标范围。'],
    })
  ),
  newText: z.string().describe(
    parameterDescription({
      description: '替换后的新文本。',
    })
  ),
  anchors: z.object({
    before: z.string().optional().describe(
      parameterDescription({
        description: '辅助定位的前置锚点。',
      })
    ),
    after: z.string().optional().describe(
      parameterDescription({
        description: '辅助定位的后置锚点。',
      })
    ),
    mustContain: z.array(textAnchorRequirementSchema).optional().describe(
      parameterDescription({
        description: '匹配窗口内必须包含的文本片段。',
      })
    ),
  }).optional().describe(
    parameterDescription({
      description: '辅助定位锚点。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文本替换操作结构。',
  })
)
const insertTextOperationSchema = z.looseObject({
  type: z.literal('insert_text').describe(
    parameterDescription({
      description: '在已解析目标范围前后插入文本。',
    })
  ),
  path: operationOptionalPathSchema,
  position: insertPositionSchema,
  text: z.string().describe(
    parameterDescription({
      description: '要插入的文本。',
    })
  ),
}).describe(
  parameterDescription({
    description: '基于已解析目标范围的插入操作结构；通常配合 targetId 使用。',
  })
)
const insertTextAtAnchorOperationSchema = z.looseObject({
  type: z.literal('insert_text_at_anchor').describe(
    parameterDescription({
      description: '按字面量锚点插入文本。',
    })
  ),
  path: operationRequiredPathSchema,
  anchorText: z.string().describe(
    parameterDescription({
      description: '用于定位插入点的字面量文本锚点。',
    })
  ),
  position: insertPositionSchema,
  text: z.string().describe(
    parameterDescription({
      description: '要插入的文本。',
    })
  ),
  expectedMatches: z.number().optional().describe(
    parameterDescription({
      description: 'anchorText 期望匹配次数，默认 1。',
    })
  ),
  skipIfAlreadyPresent: z.boolean().optional().describe(
    parameterDescription({
      description: '若文件已包含 text，是否跳过插入并生成 no-op 补丁。',
    })
  ),
}).describe(
  parameterDescription({
    description: '基于字面量锚点的插入操作结构。',
  })
)
const appendTextOperationSchema = z.looseObject({
  type: z.literal('append_text').describe(
    parameterDescription({
      description: '追加文本到文件末尾。',
    })
  ),
  path: operationRequiredPathSchema,
  text: z.string().describe(
    parameterDescription({
      description: '要追加的文本。',
    })
  ),
  skipIfAlreadyPresent: z.boolean().optional().describe(
    parameterDescription({
      description: '若文件已包含 text，是否跳过追加并生成 no-op 补丁。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文件末尾追加操作结构。',
  })
)
const prependTextOperationSchema = z.looseObject({
  type: z.literal('prepend_text').describe(
    parameterDescription({
      description: '插入文本到文件开头。',
    })
  ),
  path: operationRequiredPathSchema,
  text: z.string().describe(
    parameterDescription({
      description: '要插入到文件开头的文本。',
    })
  ),
  skipIfAlreadyPresent: z.boolean().optional().describe(
    parameterDescription({
      description: '若文件已包含 text，是否跳过插入并生成 no-op 补丁。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文件开头插入操作结构。',
  })
)
const deleteTextOperationSchema = z.looseObject({
  type: z.literal('delete_text').describe(
    parameterDescription({
      description: '删除文本。',
    })
  ),
  path: operationOptionalPathSchema,
  oldText: z.string().optional().describe(
    parameterDescription({
      description: '要删除的精确旧文本；省略时必须通过 targetId 提供目标范围。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文本删除操作结构。',
  })
)
const createFileOperationSchema = z.looseObject({
  type: z.literal('create_file').describe(
    parameterDescription({
      description: '创建文件。',
    })
  ),
  path: operationRequiredPathSchema,
  content: z.string().describe(
    parameterDescription({
      description: '新文件内容。',
    })
  ),
  overwrite: z.boolean().optional().describe(
    parameterDescription({
      description: '目标文件已存在时是否允许覆盖。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文件创建操作结构。',
  })
)
const deleteFileOperationSchema = z.looseObject({
  type: z.literal('delete_file').describe(
    parameterDescription({
      description: '删除文件。',
    })
  ),
  path: operationRequiredPathSchema,
}).describe(
  parameterDescription({
    description: '文件删除操作结构。',
  })
)
const renameFileOperationSchema = z.looseObject({
  type: z.literal('rename_file').describe(
    parameterDescription({
      description: '重命名文件。',
    })
  ),
  from: operationRequiredPathSchema.describe(
    parameterDescription({
      description: '原工作区相对路径。',
    })
  ),
  to: operationRequiredPathSchema.describe(
    parameterDescription({
      description: '新工作区相对路径。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文件重命名操作结构。',
  })
)
const replaceSymbolOperationSchema = z.looseObject({
  type: z.literal('replace_symbol').describe(
    parameterDescription({
      description: '替换 JS/TS 符号。',
    })
  ),
  path: operationOptionalPathSchema,
  symbol: symbolSelectorSchema.optional(),
  replacement: z.string().describe(
    parameterDescription({
      description: '替换后的符号文本；mode 为 body 时表示新的函数体内容。',
    })
  ),
  mode: z.enum(['whole', 'body']).optional().describe(
    parameterDescription({
      description: '替换范围：whole 替换整个符号，body 只替换函数或方法体。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JS/TS 符号替换操作结构；优先配合已解析 targetId 使用。',
  })
)
const insertAroundSymbolOperationSchema = z.looseObject({
  type: z.literal('insert_around_symbol').describe(
    parameterDescription({
      description: '在 JS/TS 符号前后插入文本。',
    })
  ),
  path: operationOptionalPathSchema,
  symbol: symbolSelectorSchema.optional(),
  position: insertPositionSchema,
  text: z.string().describe(
    parameterDescription({
      description: '要插入的文本。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JS/TS 符号相邻插入操作结构；优先配合已解析 targetId 使用。',
  })
)
const insertBeforeSymbolOperationSchema = z.looseObject({
  type: z.literal('insert_before_symbol').describe(
    parameterDescription({
      description: '在已解析 JS/TS 符号前插入文本。',
    })
  ),
  path: operationOptionalPathSchema,
  symbol: symbolSelectorSchema.optional(),
  text: z.string().describe(
    parameterDescription({
      description: '要插入的文本。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JS/TS 符号前置插入操作结构；需要 targetId 或可唯一解析的 symbol。',
  })
)
const insertAfterSymbolOperationSchema = z.looseObject({
  type: z.literal('insert_after_symbol').describe(
    parameterDescription({
      description: '在已解析 JS/TS 符号后插入文本。',
    })
  ),
  path: operationOptionalPathSchema,
  symbol: symbolSelectorSchema.optional(),
  text: z.string().describe(
    parameterDescription({
      description: '要插入的文本。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JS/TS 符号后置插入操作结构；需要 targetId 或可唯一解析的 symbol。',
  })
)
const addImportOperationSchema = z.looseObject({
  type: z.literal('add_import').describe(
    parameterDescription({
      description: '添加或合并 JS/TS import。',
    })
  ),
  path: operationOptionalPathSchema,
  importStatement: z.string().optional().describe(
    parameterDescription({
      description: '完整 import 语句；提供后优先使用。',
    })
  ),
  module: z.string().optional().describe(
    parameterDescription({
      description: '模块 specifier，例如 react 或 ./foo。',
    })
  ),
  named: z.array(importNamedBindingSchema).optional().describe(
    parameterDescription({
      description: 'named imports 列表。',
    })
  ),
  defaultImport: z.string().optional().describe(
    parameterDescription({
      description: '默认导入名称。',
    })
  ),
  namespaceImport: z.string().optional().describe(
    parameterDescription({
      description: 'namespace import 名称。',
    })
  ),
  sideEffectOnly: z.boolean().optional().describe(
    parameterDescription({
      description: '是否生成仅副作用 import。',
    })
  ),
  dedupe: z.boolean().optional().describe(
    parameterDescription({
      description: '是否跳过已存在的同语句 import，默认会去重。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JS/TS import 添加或合并操作结构；使用 importStatement，或使用 module 搭配 named/defaultImport/namespaceImport/sideEffectOnly。',
  })
)
const removeImportOperationSchema = z.looseObject({
  type: z.literal('remove_import').describe(
    parameterDescription({
      description: '移除 JS/TS import。',
    })
  ),
  path: operationOptionalPathSchema,
  importStatement: z.string().optional().describe(
    parameterDescription({
      description: '要移除的完整 import 语句。',
    })
  ),
  moduleSpecifier: z.string().optional().describe(
    parameterDescription({
      description: '要移除的 import 模块 specifier。',
    })
  ),
  module: z.string().optional().describe(
    parameterDescription({
      description: 'moduleSpecifier 的别名。',
    })
  ),
  name: z.string().optional().describe(
    parameterDescription({
      description: '只移除某个 named import；省略时移除匹配的整条 import。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JS/TS import 移除操作结构。',
  })
)
const jsonPatchOperationSchema = z.looseObject({
  type: z.literal('json_patch').describe(
    parameterDescription({
      description: '修改 JSON 文件。',
    })
  ),
  path: operationOptionalPathSchema,
  patches: z.array(jsonPatchItemSchema).describe(
    parameterDescription({
      description: '要按顺序应用的 JSON patch 列表。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'JSON 修改操作结构。',
  })
)
const customEditOperationSchema = z.looseObject({
  type: z.literal('custom').describe(
    parameterDescription({
      description: '交给自定义编辑策略处理。',
    })
  ),
  adapterId: z.string().optional().describe(
    parameterDescription({
      description: '目标自定义 adapter 或策略 id。',
    })
  ),
  payload: z.unknown().describe(
    parameterDescription({
      description: '自定义编辑策略定义的载荷。',
    })
  ),
}).describe(
  parameterDescription({
    description: '自定义编辑操作结构。',
  })
)
const editIntentSchema = z.object({
  targetId: z.string().optional().describe(
    parameterDescription({
      description: '目标解析阶段返回的稳定目标 id。',
    })
  ),
  operation: z.discriminatedUnion('type', [
    replaceTextOperationSchema,
    insertTextOperationSchema,
    insertTextAtAnchorOperationSchema,
    appendTextOperationSchema,
    prependTextOperationSchema,
    deleteTextOperationSchema,
    createFileOperationSchema,
    deleteFileOperationSchema,
    renameFileOperationSchema,
    replaceSymbolOperationSchema,
    insertAroundSymbolOperationSchema,
    insertBeforeSymbolOperationSchema,
    insertAfterSymbolOperationSchema,
    addImportOperationSchema,
    removeImportOperationSchema,
    jsonPatchOperationSchema,
    customEditOperationSchema,
  ]).describe(
    parameterDescription({
      description: '编辑操作载荷；按 type 选择对应结构，具体字段说明写在各结构字段上。',
      notes: ['已知操作结构保留未知字段，以便 workspace 插件读取扩展参数。'],
    })
  ),
  reason: z.string().optional().describe(
    parameterDescription({
      description: '该 intent 的修改原因。',
    })
  ),
  constraints: editConstraintsSchema.optional(),
}).describe(
  parameterDescription({
    description: '单个编辑 intent；可直接携带 operation，也可用 targetId 绑定已解析目标。',
  })
)
const editOperationsSchema = z.array(editIntentSchema).describe(
  parameterDescription({
    description: '编辑 intent 列表。',
    notes: ['每项包含 targetId?、operation、reason?、constraints?；operation.path 必须放在 operation 内。'],
  })
)
const stagedEditOperationsSchema = z.array(editIntentSchema).describe(
  parameterDescription({
    description: '追加到已准备事务的编辑 intent 列表。',
    notes: ['oldText 与 anchor 应指向事务暂存后的内容。'],
  })
)
const postconditionSymbolValueSchema = z.object({
  path: operationRequiredPathSchema,
  symbol: symbolSelectorSchema.describe(
    parameterDescription({
      description: '要检查的 JS/TS 符号。',
    })
  ),
}).describe(
  parameterDescription({
    description: '符号类后置条件的 value 结构。',
  })
)
const schemaValidPostconditionValueSchema = z.object({
  paths: z.array(workspacePathItemSchema).optional().describe(
    parameterDescription({
      description: '要校验 schema 的工作区相对路径列表；省略时由事务 changedFiles 或校验器决定。',
    })
  ),
  schema: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '结构化校验器使用的 schema 配置。',
    })
  ),
}).describe(
  parameterDescription({
    description: '结构化文件校验后置条件的 value 结构，用于描述校验目标。',
  })
)
const layoutPreservedPostconditionValueSchema = z.object({
  paths: z.array(workspacePathItemSchema).optional().describe(
    parameterDescription({
      description: '要检查布局稳定性的文件路径列表。',
    })
  ),
  tolerance: z.number().optional().describe(
    parameterDescription({
      description: '允许的布局差异阈值。',
    })
  ),
}).describe(
  parameterDescription({
    description: '布局稳定性后置条件的 value 结构，用于描述检查范围。',
  })
)
const formulaPreservedPostconditionValueSchema = z.object({
  paths: z.array(workspacePathItemSchema).optional().describe(
    parameterDescription({
      description: '要检查公式稳定性的表格文件路径列表。',
    })
  ),
  sheets: z.array(sheetNameItemSchema).optional().describe(
    parameterDescription({
      description: '要检查的工作表名称列表。',
    })
  ),
  ranges: z.array(cellRangeItemSchema).optional().describe(
    parameterDescription({
      description: '要检查的单元格范围列表。',
    })
  ),
}).describe(
  parameterDescription({
    description: '表格公式稳定性后置条件的 value 结构，用于描述检查范围。',
  })
)
const mustContainPostconditionSchema = z.looseObject({
  type: z.literal('must_contain').describe(
    parameterDescription({
      description: '要求事务每个 changed file 的暂存内容都包含指定字符串。',
    })
  ),
  value: z.string().describe(
    parameterDescription({
      description: '必须出现的字符串。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文本必须出现的后置条件；默认 core.postcondition 会执行。',
  })
)
const mustNotContainPostconditionSchema = z.looseObject({
  type: z.literal('must_not_contain').describe(
    parameterDescription({
      description: '要求事务每个 changed file 的暂存内容都不包含指定字符串。',
    })
  ),
  value: z.string().describe(
    parameterDescription({
      description: '禁止出现的字符串。',
    })
  ),
}).describe(
  parameterDescription({
    description: '文本禁止出现的后置条件；默认 core.postcondition 会执行。',
  })
)
const mustKeepSymbolPostconditionSchema = z.looseObject({
  type: z.literal('must_keep_symbol').describe(
    parameterDescription({
      description: '要求修改后仍能解析到指定符号。',
    })
  ),
  value: postconditionSymbolValueSchema,
}).describe(
  parameterDescription({
    description: '符号必须保留的后置条件；需要对应自定义 validator 执行。',
  })
)
const mustModifySymbolPostconditionSchema = z.looseObject({
  type: z.literal('must_modify_symbol').describe(
    parameterDescription({
      description: '要求指定符号确实被改动。',
    })
  ),
  value: postconditionSymbolValueSchema,
}).describe(
  parameterDescription({
    description: '符号必须被改动的后置条件；需要对应自定义 validator 执行。',
  })
)
const mustNotModifySymbolPostconditionSchema = z.looseObject({
  type: z.literal('must_not_modify_symbol').describe(
    parameterDescription({
      description: '要求指定符号不被改动。',
    })
  ),
  value: postconditionSymbolValueSchema,
}).describe(
  parameterDescription({
    description: '符号不能被改动的后置条件；需要对应自定义 validator 执行。',
  })
)
const changedFilesAllowlistPostconditionSchema = z.looseObject({
  type: z.literal('changed_files_allowlist').describe(
    parameterDescription({
      description: '要求 transaction.changedFiles 全部在允许列表中。',
    })
  ),
  value: z.array(workspacePathItemSchema).describe(
    parameterDescription({
      description: '允许被修改的工作区相对路径列表。',
    })
  ),
}).describe(
  parameterDescription({
    description: '变更文件必须落在允许列表内的后置条件；默认 core.postcondition 会执行。',
  })
)
const maxChangedLinesPostconditionSchema = z.looseObject({
  type: z.literal('max_changed_lines').describe(
    parameterDescription({
      description: '要求 transaction.changedLines 不超过上限。',
    })
  ),
  value: z.union([changedLineLimitNumberSchema, changedLineLimitStringSchema]).describe(
    parameterDescription({
      description: '允许修改的最大行数；字符串会按数字解析。',
    })
  ),
}).describe(
  parameterDescription({
    description: '变更行数上限后置条件；默认 core.postcondition 会执行。',
  })
)
const schemaValidPostconditionSchema = z.looseObject({
  type: z.literal('schema_valid').describe(
    parameterDescription({
      description: '要求结构化文件满足指定 schema。',
    })
  ),
  value: schemaValidPostconditionValueSchema,
}).describe(
  parameterDescription({
    description: '结构化文件校验后置条件；需要对应 adapter 或自定义 validator 执行。',
  })
)
const layoutPreservedPostconditionSchema = z.looseObject({
  type: z.literal('layout_preserved').describe(
    parameterDescription({
      description: '要求文档、表格或演示布局保持稳定。',
    })
  ),
  value: layoutPreservedPostconditionValueSchema,
}).describe(
  parameterDescription({
    description: '布局稳定性后置条件；需要对应自定义 validator 执行。',
  })
)
const formulaPreservedPostconditionSchema = z.looseObject({
  type: z.literal('formula_preserved').describe(
    parameterDescription({
      description: '要求表格公式不被破坏。',
    })
  ),
  value: formulaPreservedPostconditionValueSchema,
}).describe(
  parameterDescription({
    description: '表格公式稳定性后置条件；需要对应自定义 validator 执行。',
  })
)
const customPostconditionSchema = z.looseObject({
  type: z.literal('custom').describe(
    parameterDescription({
      description: '交给自定义 validator 消费的后置条件。',
    })
  ),
  value: z.unknown().describe(
    parameterDescription({
      description: '自定义 validator 定义的配置。',
    })
  ),
}).describe(
  parameterDescription({
    description: '自定义校验器消费的后置条件；调用方必须通过 checks 启用能消费它的校验器。',
  })
)
const postconditionSchema = z.discriminatedUnion('type', [
  mustContainPostconditionSchema,
  mustNotContainPostconditionSchema,
  mustKeepSymbolPostconditionSchema,
  mustModifySymbolPostconditionSchema,
  mustNotModifySymbolPostconditionSchema,
  changedFilesAllowlistPostconditionSchema,
  maxChangedLinesPostconditionSchema,
  schemaValidPostconditionSchema,
  layoutPreservedPostconditionSchema,
  formulaPreservedPostconditionSchema,
  customPostconditionSchema,
])
  .describe(
    parameterDescription({
      description: '事务准备后要验证的声明式不变量；按 type 选择对应 value 结构。',
      notes: [
        '默认 core.postcondition 只直接执行文本包含、文本排除、变更文件允许列表和最大变更行数这四类检查。',
        '其他类型是给 adapter 或自定义 validator 使用的声明，不应假设默认校验器会自动生效。',
      ],
    })
  )
const batchReadInputSchema = z.object({
  path: z.string().describe(
    parameterDescription({
      description: '要读取的工作区相对路径。',
    })
  ),
  range: rangeSchema.optional().describe(
    parameterDescription({
      description: '有界读取窗口。',
    })
  ),
  baseRevision: z.string().optional().describe(
    parameterDescription({
      description: '调用方期望读取的文件 revision。',
    })
  ),
  maxBytes: z.number().optional().describe(
    parameterDescription({
      description: '读取结果允许返回的最大字节数。',
    })
  ),
  maxChars: z.number().optional().describe(
    parameterDescription({
      description: '读取结果允许返回的最大字符数。',
    })
  ),
  trust: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '调用方传入的信任上下文标签。',
    })
  ),
}).describe(
  parameterDescription({
    description: '批处理中的有界读取输入结构。',
  })
)
const batchSearchInputSchema = z.object({
  query: z.string().describe(
    parameterDescription({
      description: '要在文件正文中搜索的字符串或正则表达式。',
    })
  ),
  root: z.string().optional().describe(
    parameterDescription({
      description: '限制正文搜索范围的工作区相对根目录。',
    })
  ),
  include: z.array(globPatternItemSchema).optional().describe(
    parameterDescription({
      description: '正文搜索时保留候选文件的 glob 列表。',
    })
  ),
  exclude: z.array(globPatternItemSchema).optional().describe(
    parameterDescription({
      description: '正文搜索时排除候选文件的 glob 列表。',
    })
  ),
  excludeGitignored: z.boolean().optional().describe(
    parameterDescription({
      description: '是否排除 gitignore 命中的文件。',
    })
  ),
  maxResults: z.number().optional().describe(
    parameterDescription({
      description: '最多返回的正文命中数量。',
    })
  ),
  regex: z.boolean().optional().describe(
    parameterDescription({
      description: '是否将 query 解释为正则表达式。',
    })
  ),
  caseSensitive: z.boolean().optional().describe(
    parameterDescription({
      description: '搜索是否区分大小写。',
    })
  ),
  useRipgrep: z.boolean().optional().describe(
    parameterDescription({
      description: '是否优先使用 ripgrep 执行正文搜索。',
    })
  ),
}).describe(
  parameterDescription({
    description: '批处理中的正文搜索输入结构。',
  })
)
const batchResolveInputSchema = z.object({
  path: z.string().describe(
    parameterDescription({
      description: '要解析目标的工作区相对文件路径。',
    })
  ),
  target: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '目标定位提示；可传 symbol、exactSnippet、anchors 或 lineHint。',
    })
  ),
  baseRevision: z.string().optional().describe(
    parameterDescription({
      description: '调用方观察到的文件 revision。',
    })
  ),
  expectedMatches: z.number().optional().describe(
    parameterDescription({
      description: '期望解析出的匹配数量。',
    })
  ),
  trust: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '目标提示的信任来源标签。',
    })
  ),
}).describe(
  parameterDescription({
    description: '批处理中的目标解析输入结构。',
  })
)
const batchPrepareInputSchema = z.object({
  operations: editOperationsSchema,
  evidenceId: z.string().optional().describe(
    parameterDescription({
      description: 'evidence 构建阶段返回的 evidence id；默认 core 仅透传给输入流水线。',
    })
  ),
  baseRevision: z.string().optional().describe(
    parameterDescription({
      description: '没有 targetId 自带 revision 时使用的 revision 防护。',
    })
  ),
  metadata: z.record(z.string(), z.unknown()).optional().describe(
    parameterDescription({
      description: '调用方附加到事务的元数据。',
    })
  ),
}).describe(
  parameterDescription({
    description: '批处理中的准备编辑输入结构。',
  })
)
const batchApplyInputSchema = z.object({
  transactionId: z.string().describe(
    parameterDescription({
      description: '已准备事务的 id。',
    })
  ),
}).describe(
  parameterDescription({
    description: '批处理中的应用编辑输入结构。',
  })
)
const batchValidateInputSchema = z.object({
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
}).describe(
  parameterDescription({
    description: '批处理中的校验输入结构。',
  })
)
const batchRollbackInputSchema = z.object({
  transactionId: z.string().describe(
    parameterDescription({
      description: '已应用事务的 id。',
    })
  ),
}).describe(
  parameterDescription({
    description: '批处理中的回滚输入结构。',
  })
)
const batchReadOperationSchema = z.looseObject({
  kind: z.literal('read').describe(
    parameterDescription({
      description: '执行有界读取任务。',
    })
  ),
  input: batchReadInputSchema,
}).describe(
  parameterDescription({
    description: '有界读取任务操作结构。',
  })
)
const batchSearchOperationSchema = z.looseObject({
  kind: z.literal('search').describe(
    parameterDescription({
      description: '执行正文搜索任务。',
    })
  ),
  input: batchSearchInputSchema,
}).describe(
  parameterDescription({
    description: '正文搜索任务操作结构。',
  })
)
const batchResolveOperationSchema = z.looseObject({
  kind: z.literal('resolve').describe(
    parameterDescription({
      description: '执行目标解析任务。',
    })
  ),
  input: batchResolveInputSchema,
}).describe(
  parameterDescription({
    description: '目标解析任务操作结构。',
  })
)
const batchPrepareOperationSchema = z.looseObject({
  kind: z.literal('prepare').describe(
    parameterDescription({
      description: '执行准备编辑任务。',
    })
  ),
  input: batchPrepareInputSchema,
}).describe(
  parameterDescription({
    description: '准备编辑任务操作结构。',
  })
)
const batchApplyOperationSchema = z.looseObject({
  kind: z.literal('apply').describe(
    parameterDescription({
      description: '执行应用编辑任务。',
    })
  ),
  input: batchApplyInputSchema,
}).describe(
  parameterDescription({
    description: '应用编辑任务操作结构。',
  })
)
const batchValidateOperationSchema = z.looseObject({
  kind: z.literal('validate').describe(
    parameterDescription({
      description: '执行工作区校验任务。',
    })
  ),
  input: batchValidateInputSchema,
}).describe(
  parameterDescription({
    description: '工作区校验任务操作结构。',
  })
)
const batchRollbackOperationSchema = z.looseObject({
  kind: z.literal('rollback').describe(
    parameterDescription({
      description: '执行事务回滚任务。',
    })
  ),
  input: batchRollbackInputSchema,
}).describe(
  parameterDescription({
    description: '事务回滚任务操作结构。',
  })
)
const batchOperationSchema = z.discriminatedUnion('kind', [
  batchReadOperationSchema,
  batchSearchOperationSchema,
  batchResolveOperationSchema,
  batchPrepareOperationSchema,
  batchApplyOperationSchema,
  batchValidateOperationSchema,
  batchRollbackOperationSchema,
]).describe(
  parameterDescription({
    description: '批处理任务操作载荷；按 kind 选择对应 input 结构。',
  })
)
const batchTaskSchema = z
  .object({
    id: z.string().describe(
      parameterDescription({
        description: '批处理任务 id。',
      })
    ),
    dependsOn: z.array(batchDependencyIdSchema).optional().describe(
      parameterDescription({
        description: '当前任务开始前必须成功完成的任务 id 列表。',
      })
    ),
    op: batchOperationSchema,
  })
  .describe(
    parameterDescription({
      description: '批处理中的单个任务。',
    })
  )

/** 面向 Agent/MCP 暴露的 workspace 工具定义；描述文本统一面向模型阅读。 */
const WorkspaceAgentToolSpecs: AgentToolSpec[] = [
  {
    name: wsTool.status,
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '返回工作区内核状态摘要。',
      suitable: ['需要查看插件、校验器、锁、目标与事务计数。'],
      forbidden: ['不要用它读取文件内容。', '不要用它判断未注册外部进程状态。'],
      usage: ['无需参数，直接调用。'],
      examples: ['调用参数示例：{}。'],
      notes: ['结果是内核视角的快照，不替代 git status。'],
    }),
    schema: z.object({}),
    execute: (workspace) => workspace.status(),
  },
  {
    name: wsTool.read,
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '读取已定位文件内容并附带 snapshot.revision。',
      suitable: ['需要读取已定位文件的有界正文窗口。', '编辑前需要取得最新 revision。'],
      forbidden: ['不要用于路径发现或正文搜索。', '不要无界读取整文件。'],
      usage: ['传 path 或 paths，并设置 range、maxBytes 或 maxChars。'],
      examples: [
        '调用参数示例：{ path: "src/app.ts", range: { startLine: 1, endLine: 120 }, maxBytes: 40000 }。',
      ],
      notes: ['批量读取会分别返回每个文件的 read 结果。'],
    }),
    schema: z.object({
      path: z.string().optional().describe(
        parameterDescription({
          description: '读单文件时的工作区相对路径。',
          usage: ['读取单个文件时传 path；批量读取时改传 paths。'],
        })
      ),
      paths: z.array(workspacePathItemSchema).optional().describe(
        parameterDescription({
          description: '批量读取的工作区相对路径列表。',
          usage: ['与 path 互斥；每个路径都会独立读取并返回 snapshot。'],
        })
      ),
      range: rangeSchema.optional().describe(
        parameterDescription({
          description: '有界读取窗口。',
          notes: ['常用 startLine/endLine 限制行范围，避免无界读取整文件。'],
        })
      ),
      baseRevision: z.string().optional().describe(
        parameterDescription({
          description: '调用方期望读取的文件 revision。',
          notes: ['用于确认读取内容是否仍基于已知版本。'],
        })
      ),
      maxBytes: z.number().optional().describe(
        parameterDescription({
          description: '读取结果允许返回的最大字节数。',
          usage: ['大文件读取时用它控制内存和上下文占用。'],
        })
      ),
      maxChars: z.number().optional().describe(
        parameterDescription({
          description: '读取结果允许返回的最大字符数。',
          usage: ['需要按字符预算限制内容时传入。'],
        })
      ),
      trust: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '调用方传入的信任上下文标签。',
          notes: ['用于保留上游对输入来源或安全级别的标记。'],
        })
      ),
    }),
    execute: executeWorkspaceRead,
  },
  {
    name: wsTool.stat,
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '获取单个路径的轻量元数据。',
      suitable: ['未知文件大小、类型、行数或 revision 时先检查。'],
      forbidden: ['不要用它获取正文。', '不要用它做正文搜索。'],
      usage: ['传相对 path；有 recommendedRead 时作为后续 read 的起点。'],
      examples: ['调用参数示例：{ path: "src/app.ts" }。'],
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
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '列目录或按文件名、目录名与 glob 发现路径。',
      suitable: ['需要按文件名、目录名、glob 或扩展名发现路径。'],
      forbidden: ['不要用它搜索文件正文。', '不要递归遍历时省略限制。'],
      usage: ['用 path、recursive、maxDepth、maxFiles 和 include/exclude 控制范围。'],
      examples: [
        '调用参数示例：{ path: "src", include: ["**/*.test.ts"], recursive: true, maxDepth: 4, maxFiles: 50 }。',
      ],
      notes: ['路径发现优先使用本工具，而不是正文搜索。'],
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
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '在文件正文内搜索字面量或正则。',
      suitable: ['需要定位真实出现在文件内容里的字符串、符号片段或正则。'],
      forbidden: ['不要用路径片段当正文查询。', '不要在整仓库运行过宽正则。'],
      usage: ['用 query 搜正文，并用 root/include/exclude/maxResults 收窄候选。'],
      examples: [
        '调用参数示例：{ query: "function normalizePath", root: "src", include: ["**/*.ts"], maxResults: 20 }。',
      ],
      notes: ['按文件名或文件夹名发现路径时使用路径发现工具。'],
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
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '列出单文件中由适配器抽取的符号列表。',
      suitable: ['需要按函数、类、变量或类型名定位目标。'],
      forbidden: ['不要用它跨文件搜索正文。', '无符号适配器时改用正文搜索或有界读取。'],
      usage: ['传相对 path，根据返回 name/kind/container 继续解析稳定目标。'],
      examples: ['调用参数示例：{ path: "src/config.ts" }。'],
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
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description:
        '将用户或模型给出的目标解析为带版本的 targetId；编辑应优先用 targetId 而非裸行号。',
      suitable: ['需要把符号、文本锚点或行范围变成稳定目标。'],
      forbidden: ['不要用它发现文件路径或搜索正文全集。', '不要沿用旧 revision 的 targetId。'],
      usage: ['传 path 和 target；expectedMatches 可要求唯一匹配。'],
      examples: [
        '调用参数示例：{ path: "src/workspace.ts", target: { symbol: { name: "runWithLease" } }, expectedMatches: 1 }。',
      ],
      notes: ['targetId 绑定 revision，文件变更后应重新解析。'],
    }),
    schema: z.object({
      path: z.string().describe(
        parameterDescription({
          description: '要解析目标的工作区相对文件路径。',
          usage: ['通常先由路径发现或正文搜索定位该文件。'],
        })
      ),
      target: z.record(z.string(), z.unknown()).optional().describe(
        parameterDescription({
          description: '目标定位提示。',
          usage: ['可传 symbol、exactSnippet、anchors 或 lineHint。'],
        })
      ),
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
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '生成紧凑且可追溯的 EvidencePack。',
      suitable: ['复杂补丁、综合回答或编辑前需要紧凑且可追溯的证据包。'],
      forbidden: ['不要把它当完整文件读取。', '不要用过宽范围制造低信号 EvidencePack。'],
      protocol: [
        '路径发现或正文搜索 -> 轻量元数据或有界读取 -> 目标解析 -> evidence 构建。',
        '路径发现和正文搜索只负责定位候选；元数据检查只取轻量信息；读取必须按 range、maxBytes 或 maxChars 有界。',
        '目标解析产生带 revision 的 targetId；evidence 构建产生目标附近上下文、revision、citation 与 EvidencePack。',
        '证据不足、低置信或互相矛盾时，改写 query、收窄 filter 或读取相邻 bounded range 后再回答或编辑。',
      ],
      usage: ['优先传 targetId；没有 targetId 时传 path+range 和 include.currentWindow。'],
      examples: [
        '调用参数示例：{ target: { targetId: "target_123" }, include: { currentWindow: true, windowLinesBefore: 8, windowLinesAfter: 8 } }。',
      ],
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
    description: toolDescription({
      categoryId: 'workspace-edit',
      description: '准备编辑事务并返回预览 diff。',
      suitable: ['需要先审阅补丁再决定是否写盘。', '需要生成 transactionId 供后续校验或应用。'],
      forbidden: ['不要把它当成实际写盘操作。', '不要在无证据的情况下准备高风险修改。'],
      usage: ['operations 每项使用 { operation } 或 { targetId, operation }。'],
      examples: [
        '调用参数示例：{ operations: [{ operation: { type: "replace_text", path: "src/auth.ts", oldText: "return false", newText: "return true" } }] }。',
      ],
      notes: ['没有 targetId 时，路径必须写在 operation.path。'],
    }),
    schema: z.object({
      operations: editOperationsSchema,
      evidenceId: z.string().optional().describe(
        parameterDescription({
          description: 'evidence 构建阶段返回的 evidence id；默认 core 仅透传给输入流水线。',
        })
      ),
      baseRevision: z.string().optional().describe(
        parameterDescription({
          description: '没有 targetId 自带 revision 时使用的 revision 防护。',
        })
      ),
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
    description: toolDescription({
      categoryId: 'workspace-edit',
      description: '修补已准备的编辑事务。',
      suitable: ['预览后发现需要追加局部修改。', '需要在同一个 transactionId 内合并补丁。'],
      forbidden: ['不要用于已经应用或回滚的事务。', '不要用旧文件内容作为 staged overlay 的锚点。'],
      usage: ['传 transactionId 与增量 operations。'],
      examples: [
        '调用参数示例：{ transactionId: "tx_123", operations: [{ operation: { type: "add_import", path: "src/app.ts", importStatement: "import { foo } from \'./foo\'" } }] }。',
      ],
      notes: ['oldText 与 anchor 应针对事务暂存后的内容。'],
    }),
    schema: z.object({
      transactionId: z.string().describe(
        parameterDescription({
          description: '要修补的已准备事务 id。',
        })
      ),
      operations: stagedEditOperationsSchema,
      evidenceId: z.string().optional().describe(
        parameterDescription({
          description: 'evidence 构建阶段返回的 evidence id；默认 core 仅透传给输入流水线。',
        })
      ),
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
    description: toolDescription({
      categoryId: 'workspace-edit',
      description: '一步准备、校验并按需应用编辑事务。',
      suitable: ['需要快速完成低到中风险补丁。', '希望校验失败时自动避免写盘。'],
      forbidden: [
        '不要用于需要人工审阅大型 diff 的修改。',
        '不要把格式整理检查误当作默认最终验证。',
      ],
      usage: ['传 operations；autoApply 为 false 时只返回校验结果。'],
      examples: [
        '调用参数示例：{ operations: [{ operation: { type: "replace_text", path: "src/auth.ts", oldText: "return false", newText: "return true" } }], postconditions: [{ type: "must_contain", value: "return true" }] }。',
      ],
      notes: ['Prettier/ESLint 默认延后，显式放入 checks 时才运行。'],
    }),
    schema: z.object({
      operations: editOperationsSchema,
      evidenceId: z.string().optional().describe(
        parameterDescription({
          description: 'evidence 构建阶段返回的 evidence id；默认 core 仅透传给输入流水线。',
        })
      ),
      baseRevision: z.string().optional().describe(
        parameterDescription({
          description: '没有 targetId 自带 revision 时使用的 revision 防护。',
        })
      ),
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
    description: toolDescription({
      categoryId: 'workspace-edit',
      description: '应用已准备的编辑事务。',
      suitable: ['已经审阅并确认准备事务的 diff。'],
      forbidden: ['不要应用未知来源或过期事务。', '不要跳过必要校验直接写盘。'],
      usage: ['传已准备事务的 transactionId。'],
      examples: ['调用参数示例：{ transactionId: "tx_123" }。'],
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
    description: toolDescription({
      categoryId: 'workspace-edit',
      description: '运行工作区注册校验。',
      suitable: ['需要验证暂存事务或指定路径。'],
      forbidden: [
        '不要把未注册的外部命令名称当作内置校验器。',
        '不要把通过校验等同于完整测试套件通过。',
      ],
      usage: ['传 transactionId、paths 或 postconditions。'],
      examples: [
        '调用参数示例：{ transactionId: "tx_123", checks: ["core.postcondition"], postconditions: [{ type: "must_contain", value: "return true" }] }。',
      ],
      notes: ['可用校验器来自当前 workspace status。'],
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
    description: toolDescription({
      categoryId: 'workspace-edit',
      description: '回滚已应用的编辑事务。',
      suitable: ['需要撤销先前已应用或已直接提交写入的补丁。'],
      forbidden: ['不要用于尚未应用的事务。', '不要假设它能还原事务之后的人工改动。'],
      usage: ['传已应用事务的 transactionId。'],
      examples: ['调用参数示例：{ transactionId: "tx_123" }。'],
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
    description: toolDescription({
      categoryId: 'workspace-inspect',
      description: '查看事务的统一 diff。',
      suitable: ['需要审阅准备中或已记录事务的补丁内容。'],
      forbidden: ['不要用它读取完整文件。', '不要把 diff 当作最新磁盘快照。'],
      usage: ['传 transactionId；省略时按内核实现返回可用 diff 信息。'],
      examples: ['调用参数示例：{ transactionId: "tx_123" }。'],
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
    description: toolDescription({
      categoryId: 'workspace-execute',
      description: '以有界并发执行工作区任务批次。',
      suitable: ['需要批量读取、搜索、解析、准备、应用或校验。'],
      forbidden: ['不要把互相依赖的任务省略 dependsOn。', '不要用过高并发压测工作区。'],
      usage: ['传 tasks，并用 concurrency、dependsOn、atomic 控制执行。'],
      examples: [
        '调用参数示例：{ tasks: [{ id: "read-a", op: { kind: "read", input: { path: "src/a.ts", maxBytes: 20000 } } }, { id: "validate-a", dependsOn: ["read-a"], op: { kind: "validate", input: { paths: ["src/a.ts"] } } }], concurrency: 2 }。',
      ],
      notes: ['任务图按 DAG 依赖执行。'],
    }),
    schema: z.object({
      tasks: z.array(batchTaskSchema).describe(
        parameterDescription({
          description: '要执行的任务列表。',
        })
      ),
      concurrency: z.number().optional().describe(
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
    execute: (workspace, input) => workspace.runBatch(input),
  },
]

export { WorkspaceAgentToolSpecs }
