import type { ToolCategoryId } from '../types/tool'

type NonEmptyDescriptionItems = readonly [string, ...string[]]

interface StructuredToolDescriptionSpec {
  description: string
  suitable: NonEmptyDescriptionItems
  forbidden: NonEmptyDescriptionItems
  protocol?: NonEmptyDescriptionItems
  usage: NonEmptyDescriptionItems
  examples: NonEmptyDescriptionItems
  notes: NonEmptyDescriptionItems
}

interface StructuredParameterDescriptionSpec {
  description: string
  values?: NonEmptyDescriptionItems
  usage?: NonEmptyDescriptionItems
  notes?: NonEmptyDescriptionItems
}

interface ToolDescriptionLike {
  description: string
}

const StructuredToolDescriptionSections = [
  '描述',
  '适合',
  '禁止',
  '强制流程',
  '用法',
  '示例',
  '注意',
] as const

const StructuredToolDescriptionSectionOrder: ReadonlyMap<string, number> = new Map(
  StructuredToolDescriptionSections.map((section, index) => [section, index])
)

const RequiredListSections: ReadonlySet<string> = new Set([
  '适合',
  '禁止',
  '用法',
  '示例',
  '注意',
])

const OptionalToolListSections: ReadonlySet<string> = new Set(['强制流程'])

const StructuredParameterDescriptionSections = ['描述', '取值', '用法', '注意'] as const

const StructuredParameterDescriptionSectionOrder: ReadonlyMap<string, number> = new Map(
  StructuredParameterDescriptionSections.map((section, index) => [section, index])
)

const OptionalParameterListSections: ReadonlySet<string> = new Set(['取值', '用法', '注意'])

function normalizeDescriptionText(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function normalizeListItems(items: readonly string[]): string[] {
  return items.map((item) => item.trim()).filter((item) => item.length > 0)
}

function renderListSection(title: string, items: readonly string[]): string {
  const normalizedItems = normalizeListItems(items)

  return `${title}：\n${normalizedItems.map((item) => `- ${item}`).join('\n')}`
}

function renderToolDescription(spec: StructuredToolDescriptionSpec): string {
  const description = normalizeDescriptionText(spec.description)
  const sections = [
    `描述：${description}`,
    renderListSection('适合', spec.suitable),
    renderListSection('禁止', spec.forbidden),
    spec.protocol ? renderListSection('强制流程', spec.protocol) : null,
    renderListSection('用法', spec.usage),
    renderListSection('示例', spec.examples),
    renderListSection('注意', spec.notes),
  ].filter((section): section is string => Boolean(section))

  return sections.join('\n\n')
}

function renderParameterDescription(spec: StructuredParameterDescriptionSpec): string {
  const description = normalizeDescriptionText(spec.description)
  const sections = [
    `描述：${description}`,
    spec.values ? renderListSection('取值', spec.values) : null,
    spec.usage ? renderListSection('用法', spec.usage) : null,
    spec.notes ? renderListSection('注意', spec.notes) : null,
  ].filter((section): section is string => Boolean(section))

  return sections.join('\n\n')
}

function isStructuredListSection(block: string): boolean {
  const lines = block.split('\n')
  if (lines.length < 2) {
    return false
  }

  return lines.slice(1).every((line) => line.startsWith('- ') && line.slice(2).trim().length > 0)
}

function isStructuredToolDescription(description: string): boolean {
  const trimmed = description.trim()
  if (!trimmed.startsWith('描述：')) {
    return false
  }

  const blocks = trimmed.split(/\n{2,}/)
  const descriptionText = blocks[0]?.slice('描述：'.length).trim() ?? ''
  if (descriptionText.length === 0) {
    return false
  }

  const seenSections = new Set<string>(['描述'])
  let previousOrder = StructuredToolDescriptionSectionOrder.get('描述') ?? 0

  for (const block of blocks.slice(1)) {
    const firstLine = block.split('\n')[0] ?? ''
    const section = firstLine.endsWith('：') ? firstLine.slice(0, -1) : ''
    const sectionOrder = StructuredToolDescriptionSectionOrder.get(section)
    if (
      sectionOrder === undefined ||
      (!RequiredListSections.has(section) && !OptionalToolListSections.has(section)) ||
      seenSections.has(section) ||
      sectionOrder < previousOrder ||
      !isStructuredListSection(block)
    ) {
      return false
    }

    seenSections.add(section)
    previousOrder = sectionOrder
  }

  for (const section of StructuredToolDescriptionSections) {
    if (!OptionalToolListSections.has(section) && !seenSections.has(section)) {
      return false
    }
  }

  return true
}

function isStructuredParameterDescription(description: string): boolean {
  const trimmed = description.trim()
  if (!trimmed.startsWith('描述：')) {
    return false
  }

  const blocks = trimmed.split(/\n{2,}/)
  const descriptionText = blocks[0]?.slice('描述：'.length).trim() ?? ''
  if (descriptionText.length === 0) {
    return false
  }

  const seenSections = new Set<string>(['描述'])
  let previousOrder = StructuredParameterDescriptionSectionOrder.get('描述') ?? 0

  for (const block of blocks.slice(1)) {
    const firstLine = block.split('\n')[0] ?? ''
    const section = firstLine.endsWith('：') ? firstLine.slice(0, -1) : ''
    const sectionOrder = StructuredParameterDescriptionSectionOrder.get(section)
    if (
      sectionOrder === undefined ||
      !OptionalParameterListSections.has(section) ||
      seenSections.has(section) ||
      sectionOrder < previousOrder ||
      !isStructuredListSection(block)
    ) {
      return false
    }

    seenSections.add(section)
    previousOrder = sectionOrder
  }

  return true
}

function structureToolDescriptionForModel(
  input: StructuredToolDescriptionSpec & { categoryId: ToolCategoryId }
): string {
  const trimmed = input.description.trim()
  if (isStructuredToolDescription(trimmed)) {
    return trimmed
  }

  return renderToolDescription({
    description: trimmed,
    suitable: input.suitable,
    forbidden: input.forbidden,
    usage: input.usage,
    examples: input.examples,
    protocol: input.protocol,
    notes: input.notes,
  })
}

function structureToolDescriptionsForCategory<
  TTool extends ToolDescriptionLike,
  TMap extends Record<string, TTool>,
>(tools: TMap, categoryId: ToolCategoryId): TMap {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const description = tool.description.trim()
      if (!isStructuredToolDescription(description)) {
        throw new Error(`Tool ${categoryId}/${name} description is not fully structured`)
      }

      return [
        name,
        {
          ...tool,
          description,
        },
      ]
    })
  ) as TMap
}

export {
  isStructuredParameterDescription,
  isStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
}
export type { StructuredParameterDescriptionSpec, StructuredToolDescriptionSpec }
