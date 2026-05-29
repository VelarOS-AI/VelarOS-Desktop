import { type z } from 'zod'

import { isArray, isBoolean, isNull, isNumber, isRecord, isString } from '@velaros/core/typeGuards'
import type { ToolCategoryId } from '@velaros/core/types'
import { structureToolDescriptionForModel as toolDescription } from '@velaros/core/utils/ToolDescription'

import type { AgentToolSpec } from './agent-tools.js'

type NonEmpty<T> = readonly [T, ...T[]]

/** 工具角色 → 模型可见的工具类目；让作者按职责声明，而不是记类目字符串。 */
type WorkspaceToolRole = 'inspect' | 'edit' | 'execute'

const RoleToCategoryId: Record<WorkspaceToolRole, ToolCategoryId> = {
  inspect: 'workspace-inspect',
  edit: 'workspace-edit',
  execute: 'workspace-execute',
}

interface ToolDescriptionSpec {
  role: WorkspaceToolRole
  /** 一句话职责说明，渲染进「描述」。 */
  summary: string
  suitable: NonEmpty<string>
  forbidden: NonEmpty<string>
  usage: NonEmpty<string>
  /** 强类型示例对象；既渲染进「示例」，又在构建期按 schema 校验，杜绝示例与 schema 漂移。 */
  examples: NonEmpty<Record<string, unknown>>
  notes: NonEmpty<string>
  /** 仅 build_evidence 等需要时给出的强制流程。 */
  protocol?: NonEmpty<string>
}

interface DefineWorkspaceToolInput<TInput> extends ToolDescriptionSpec {
  name: string
  schema: z.ZodType<TInput>
  executeSchema?: z.ZodType<TInput>
  execute: AgentToolSpec<TInput>['execute']
}

/**
 * 工具示例输入的单一事实来源（L3/L5）：name -> 强类型示例对象数组。
 * 测试会用对应工具的 schema 逐个 parse，确保示例永远是合法调用。
 */
const WorkspaceToolExampleInputs = new Map<string, ReadonlyArray<Record<string, unknown>>>()

/** 把示例对象序列化成紧凑的 JS 风格字面量，控制 token 占用并贴近团队既有示例风格。 */
function serializeExample(value: unknown): string {
  if (isString(value)) return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  if (isNumber(value) || isBoolean(value)) return String(value)
  if (isNull(value)) return 'null'
  if (isArray(value)) return `[${value.map(serializeExample).join(', ')}]`
  if (isRecord(value)) {
    const entries = Object.entries(value).map(([key, nested]) => {
      const renderedKey = /^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`
      return `${renderedKey}: ${serializeExample(nested)}`
    })
    return entries.isEmpty ? '{}' : `{ ${entries.join(', ')} }`
  }
  return 'null'
}

function renderExamples(examples: NonEmpty<Record<string, unknown>>): NonEmpty<string> {
  return examples.map((example) => `调用参数示例：${serializeExample(example)}。`) as unknown as NonEmpty<string>
}

/**
 * 数据驱动地构建工具描述（L2/L3）。
 * 作者只填结构化字段与强类型示例：描述文案由 structureToolDescriptionForModel 统一渲染、
 * 重复语义从 tool-concepts 引用、示例对象登记进 registry 供构建期按 schema 校验。
 * 返回渲染好的描述字符串，调用方仍以普通对象字面量声明工具，保持数组结构清晰。
 */
export function buildToolDescription(name: string, spec: ToolDescriptionSpec): string {
  WorkspaceToolExampleInputs.set(name, spec.examples)
  return toolDescription({
    categoryId: RoleToCategoryId[spec.role],
    description: spec.summary,
    suitable: spec.suitable,
    forbidden: spec.forbidden,
    usage: spec.usage,
    examples: renderExamples(spec.examples),
    protocol: spec.protocol,
    notes: spec.notes,
  })
}

/** 数据驱动地声明整个工具（描述 + schema + execute）。 */
export function defineWorkspaceTool<TInput>(input: DefineWorkspaceToolInput<TInput>): AgentToolSpec<TInput> {
  return {
    name: input.name,
    description: buildToolDescription(input.name, input),
    schema: input.schema,
    executeSchema: toOptional(input.executeSchema),
    execute: input.execute,
  }
}

/** 供测试读取每个工具登记的强类型示例输入。 */
export function getWorkspaceToolExampleInputs(): ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>> {
  return WorkspaceToolExampleInputs
}
