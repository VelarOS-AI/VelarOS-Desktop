import type {
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonStep,
  BrowserTargetActionOptions,
} from '@velaros/core/types'

/** 判断 recipe step 是否属于当前 runner 支持执行的步骤类型。 */
function isExecutableRecipeStep(
  step: BrowserRecipeSkeletonStep
): step is BrowserRecipeSkeletonStep & {
  kind: 'click_action' | 'fill_field' | 'follow_link'
} {
  return step.kind === 'click_action' || step.kind === 'fill_field' || step.kind === 'follow_link'
}

/** recipe 步骤在预览/执行过程中的状态。 */
type BrowserRecipeRunStepStatus = 'ready' | 'executed' | 'skipped' | 'not_found' | 'missing_input'

/** 单个 recipe 步骤的预览或执行结果。 */
interface BrowserRecipeRunStepResult {
  /** recipe step id。 */
  id: string
  /** step 类型。 */
  kind: BrowserRecipeSkeletonStep['kind']
  /** 当前步骤状态。 */
  status: BrowserRecipeRunStepStatus
  /** 实际要执行的浏览器动作。 */
  action: Nullable<'click' | 'fill'>
  /** 给模型/用户看的状态说明。 */
  message: string
  /** fill_field 对应的 input.name。 */
  inputName?: string
  /** target CSS，便于调试未命中。 */
  targetCss?: LooseOptional<string>
  /** target role，便于调试未命中。 */
  targetRole?: LooseOptional<string>
  /** target text，便于调试未命中。 */
  targetText?: LooseOptional<string>
  /** runtime 返回的原始执行结果。 */
  result?: unknown
  /** 执行错误信息。 */
  error?: string
}

/** 单个步骤的执行计划：是否 ready、动作是什么、缺什么输入。 */
interface BrowserRecipeStepPlan {
  /** 原始 recipe step。 */
  step: BrowserRecipeSkeletonStep
  /** 预执行状态。 */
  status: Extract<BrowserRecipeRunStepStatus, 'ready' | 'skipped' | 'missing_input'>
  /** 可直接交给 browser.performTargetAction 的动作。 */
  action: Nullable<BrowserTargetActionOptions>
  /** 计划说明。 */
  message: string
  /** 该步骤使用的 input.name。 */
  inputName?: string
}

/** 将一个 recipe step 编译成可执行动作或跳过/缺输入状态。 */
function buildRecipeStepPlan(
  step: BrowserRecipeSkeletonStep,
  inputs: Record<string, string>
): BrowserRecipeStepPlan {
  // condition 支持 {{inputName}} 占位；解析后为空则跳过该步骤。
  if (step.condition !== undefined && step.condition != null) {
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

  // 只执行 runner 支持的步骤类型，且必须有 target。
  if (!isExecutableRecipeStep(step) || !step.target) {
    return {
      step,
      status: 'skipped',
      action: null,
      message: step.target ? '不可执行步骤，已跳过。' : '缺少 target，已跳过。',
    }
  }

  // fill_field 需要 input schema，并从调用方 inputs 中取值。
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
    // 必填输入缺失会阻止真实执行；可选输入缺失只跳过该步骤。
    if (!hasInput) {
      return {
        step,
        status: step.input.required ? 'missing_input' : 'skipped',
        action: null,
        message: step.input.required ? `缺少必填输入：${inputName}` : `缺少可选输入：${inputName}`,
        inputName,
      }
    }

    // input 存在时生成 fill 动作。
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

  // click_action/follow_link 都映射成 click 动作。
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

/** 收集 recipe 声明的必填/可选输入名。 */
function getRecipeInputNames(recipe: BrowserRecipeSkeleton): {
  requiredInputNames: string[]
  optionalInputNames: string[]
} {
  const requiredInputNames = new Set<string>()
  const optionalInputNames = new Set<string>()

  // 多个步骤可能引用同一 input.name，用 Set 去重。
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

/** 为整个 recipe 构建执行计划；dryRun 和真实执行都会先走这里。 */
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
  // 先过滤出 runner 支持的步骤，再按 maxSteps 截断。
  const executableSteps = recipe.suggestedSteps.filter(isExecutableRecipeStep)
  const limitedSteps = executableSteps.slice(0, maxSteps ?? executableSteps.length)
  const inputNames = getRecipeInputNames(recipe)
  // 调用方多传的输入保留下来，便于提示输入名拼错。
  const unusedInputNames = Object.keys(inputs).filter(
    (inputName) =>
      !inputNames.requiredInputNames.includes(inputName) &&
      !inputNames.optionalInputNames.includes(inputName)
  )
  const stepPlan = limitedSteps.map((step) => buildRecipeStepPlan(step, inputs))
  // 缺失输入详情单独提取，runBrowserRecipeSkeleton 会据此阻止真实执行。
  const missingInputs = stepPlan
    .filter((entry) => entry.status === 'missing_input')
    .map((entry) => ({
      stepId: entry.step.id,
      name: entry.step.input?.name ?? entry.inputName ?? entry.step.id,
      label: entry.step.input?.label ?? entry.step.text ?? entry.step.id,
      type: entry.step.input?.type ?? 'text',
      required: entry.step.input?.required ?? true,
    }))
  // previewStepResults 是 dryRun 返回值，也用于读 recipe 时的可执行预览。
  const previewStepResults: BrowserRecipeRunStepResult[] = stepPlan.map((entry) => ({
    id: entry.step.id,
    kind: entry.step.kind,
    status: entry.status,
    action: (isPresent(entry.action?.action) ? entry.action?.action : null),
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
