import type {
  BrowserElementSelection,
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonStep,
  BrowserRecipeSkeletonStepKind,
} from '@velaros/core/types'

const DefaultPickerRecipePath = 'recipes/picker-steps.json'

export function buildRecipeStepFromElementSelection(input: {
  selection: BrowserElementSelection
  stepKind?: BrowserRecipeSkeletonStepKind
  sequence?: number
}): BrowserRecipeSkeletonStep {
  const kind = input.stepKind ?? inferRecipeStepKind(input.selection)
  const target = {
    css: input.selection.target?.css ?? input.selection.selector,
    role: input.selection.target?.role ?? input.selection.role,
    text: input.selection.target?.text ?? input.selection.text,
    name: input.selection.target?.name ?? input.selection.attributes?.name ?? null,
    attributes: input.selection.target?.attributes ?? input.selection.attributes,
  }

  return {
    id: `step_${kind}_${input.sequence ?? Date.now()}`,
    kind,
    title: input.selection.label || input.selection.text || kind,
    instruction:
      kind === 'fill_field'
        ? `填写 ${input.selection.label || input.selection.text || '字段'}。`
        : `点击 ${input.selection.label || input.selection.text || '目标元素'}。`,
    target,
    text: input.selection.text || undefined,
  }
}

function inferRecipeStepKind(selection: BrowserElementSelection): BrowserRecipeSkeletonStepKind {
  const tagName = selection.tagName.toLowerCase()
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    return 'fill_field'
  }

  if (tagName === 'a') {
    return 'follow_link'
  }

  return 'click_action'
}

export function appendRecipeStepToSkeleton(
  skeleton: BrowserRecipeSkeleton,
  step: BrowserRecipeSkeletonStep
): BrowserRecipeSkeleton {
  return {
    ...skeleton,
    suggestedSteps: [...skeleton.suggestedSteps, step],
  }
}

export function createPickerRecipeSkeleton(input: {
  url: string
  title: string
  step: BrowserRecipeSkeletonStep
}): BrowserRecipeSkeleton {
  return {
    version: 1,
    url: input.url,
    title: input.title,
    summary: 'Steps captured from element picker.',
    generatedAt: Date.now(),
    sourceSnapshotPath: null,
    sectionHeadings: [],
    primaryLinks: [],
    inputs: [],
    suggestedSteps: [input.step],
  }
}

export { DefaultPickerRecipePath }
