import type {
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonStep,
  BrowserTargetActionOptions,
} from '@shared/types'

function isExecutableRecipeStep(
  step: BrowserRecipeSkeletonStep
): step is BrowserRecipeSkeletonStep & {
  kind: 'click_action' | 'fill_field' | 'follow_link'
} {
  return step.kind === 'click_action' || step.kind === 'fill_field' || step.kind === 'follow_link'
}

type BrowserRecipeRunStepStatus = 'ready' | 'executed' | 'skipped' | 'not_found' | 'missing_input'

interface BrowserRecipeRunStepResult {
  id: string
  kind: BrowserRecipeSkeletonStep['kind']
  status: BrowserRecipeRunStepStatus
  action: 'click' | 'fill' | null
  message: string
  inputName?: string
  targetCss?: string | null
  targetRole?: string | null
  targetText?: string | null
  result?: unknown
  error?: string
}

interface BrowserRecipeStepPlan {
  step: BrowserRecipeSkeletonStep
  status: Extract<BrowserRecipeRunStepStatus, 'ready' | 'skipped' | 'missing_input'>
  action: BrowserTargetActionOptions | null
  message: string
  inputName?: string
}

function buildRecipeStepPlan(
  step: BrowserRecipeSkeletonStep,
  inputs: Record<string, string>
): BrowserRecipeStepPlan {
  if (step.condition !== undefined && step.condition !== null) {
    const resolved = step.condition.replace(/\{\{(\w+)\}\}/g, (_m, key) => inputs[key] ?? '')
    if (!resolved.trim()) {
      return {
        step,
        status: 'skipped',
        action: null,
        message: `条件不满足（condition: ${step.condition}），已跳过。`,
      }
    }
  }

  if (!isExecutableRecipeStep(step) || !step.target) {
    return {
      step,
      status: 'skipped',
      action: null,
      message: step.target ? '不可执行步骤，已跳过。' : '缺少 target，已跳过。',
    }
  }

  if (step.kind === 'fill_field') {
    if (!step.input) {
      return {
        step,
        status: 'skipped',
        action: null,
        message: '缺少 input schema，已跳过。',
      }
    }

    const inputName = step.input.name
    const hasInput = Object.prototype.hasOwnProperty.call(inputs, inputName)
    if (!hasInput) {
      return {
        step,
        status: step.input.required ? 'missing_input' : 'skipped',
        action: null,
        message: step.input.required ? `缺少必填输入：${inputName}` : `缺少可选输入：${inputName}`,
        inputName,
      }
    }

    return {
      step,
      status: 'ready',
      action: {
        action: 'fill',
        target: step.target,
        value: inputs[inputName],
      },
      message: '准备填入字段。',
      inputName,
    }
  }

  return {
    step,
    status: 'ready',
    action: {
      action: 'click',
      target: step.target,
    },
    message: '准备点击目标。',
  }
}

function getRecipeInputNames(recipe: BrowserRecipeSkeleton): {
  requiredInputNames: string[]
  optionalInputNames: string[]
} {
  const requiredInputNames = new Set<string>()
  const optionalInputNames = new Set<string>()

  for (const step of recipe.suggestedSteps) {
    if (!step.input) {
      continue
    }

    if (step.input.required) {
      requiredInputNames.add(step.input.name)
    } else {
      optionalInputNames.add(step.input.name)
    }
  }

  return {
    requiredInputNames: [...requiredInputNames],
    optionalInputNames: [...optionalInputNames],
  }
}

function buildRecipeExecutionPlan(
  recipe: BrowserRecipeSkeleton,
  inputs: Record<string, string>,
  maxSteps?: number
): {
  executableSteps: BrowserRecipeSkeletonStep[]
  limitedSteps: BrowserRecipeSkeletonStep[]
  inputNames: {
    requiredInputNames: string[]
    optionalInputNames: string[]
  }
  unusedInputNames: string[]
  stepPlan: BrowserRecipeStepPlan[]
  missingInputs: Array<{
    stepId: string
    name: string
    label: string
    type: string
    required: boolean
  }>
  previewStepResults: BrowserRecipeRunStepResult[]
  readyStepCount: number
  missingInputCount: number
  skippedStepCount: number
} {
  const executableSteps = recipe.suggestedSteps.filter(isExecutableRecipeStep)
  const limitedSteps = executableSteps.slice(0, maxSteps ?? executableSteps.length)
  const inputNames = getRecipeInputNames(recipe)
  const unusedInputNames = Object.keys(inputs).filter(
    (inputName) =>
      !inputNames.requiredInputNames.includes(inputName) &&
      !inputNames.optionalInputNames.includes(inputName)
  )
  const stepPlan = limitedSteps.map((step) => buildRecipeStepPlan(step, inputs))
  const missingInputs = stepPlan
    .filter((entry) => entry.status === 'missing_input')
    .map((entry) => ({
      stepId: entry.step.id,
      name: entry.step.input?.name ?? entry.inputName ?? entry.step.id,
      label: entry.step.input?.label ?? entry.step.text ?? entry.step.id,
      type: entry.step.input?.type ?? 'text',
      required: entry.step.input?.required ?? true,
    }))
  const previewStepResults: BrowserRecipeRunStepResult[] = stepPlan.map((entry) => ({
    id: entry.step.id,
    kind: entry.step.kind,
    status: entry.status,
    action: entry.action?.action ?? null,
    message: entry.message,
    inputName: entry.inputName,
  }))

  return {
    executableSteps,
    limitedSteps,
    inputNames,
    unusedInputNames,
    stepPlan,
    missingInputs,
    previewStepResults,
    readyStepCount: previewStepResults.filter((step) => step.status === 'ready').length,
    missingInputCount: missingInputs.length,
    skippedStepCount: previewStepResults.filter(
      (step) => step.status !== 'ready' && step.status !== 'executed'
    ).length,
  }
}

type BrowserRecipeExecutionPlan = ReturnType<typeof buildRecipeExecutionPlan>

export { buildRecipeExecutionPlan }
export type {
  BrowserRecipeExecutionPlan,
  BrowserRecipeRunStepResult,
  BrowserRecipeRunStepStatus,
  BrowserRecipeStepPlan,
}
