const PLAN_MODE_HINT_PATTERN = /计划|规划|\bplans?\b|\bplanning\b/i
const PLAN_MODE_NEGATION_PATTERN =
  /(不要|别|无需|不需要|不用|别用|不要用).{0,12}(计划|规划)|\b(no|without|dont|don't|do not|skip|avoid)\b.{0,24}\b(plans?|planning)\b/i
const PROPOSAL_MODE_HINT_PATTERN =
  /方案模式|(?:先|只|帮我|给我|出|写|做|整理|设计).{0,10}(?:一份|一个)?(?:技术|产品|实施|设计|改造|解决)?方案|方案评审|proposal mode|(?:draft|write|create|design).{0,20}\bproposal\b/i
const PROPOSAL_MODE_NEGATION_PATTERN =
  /(不要|别|无需|不需要|不用|别用|不要用|关闭).{0,12}(方案模式|方案评审|出方案)|\b(no|without|dont|don't|do not|skip|avoid|disable)\b.{0,24}\bproposal(?: mode)?\b/i
const GOAL_MODE_HINT_PATTERN =
  /目标模式|完成前不(?:要)?停|直到(?:任务|目标|这个|这件事)?.{0,12}完成|一直(?:跑|做|执行|推进).{0,18}(?:完成|做完|收尾)|完整(?:完成|收尾)|\bgoal mode\b|\bkeep going\b.{0,32}\b(?:until|till)\b.{0,32}\b(?:done|complete|completed|finished)\b|\bcomplete\b.{0,24}\bwhole goal\b|\bend[- ]to[- ]end\b/i
const GOAL_MODE_NEGATION_PATTERN =
  /(不要|别|无需|不需要|不用|别用|不要用|关闭).{0,12}(目标模式|一直运行|持续运行)|\b(no|without|dont|don't|do not|skip|avoid|disable)\b.{0,24}\bgoal mode\b/i

export function detectPlanModePromptHint(input: string): boolean {
  const text = input.trim()
  return !!text && PLAN_MODE_HINT_PATTERN.test(text) && !PLAN_MODE_NEGATION_PATTERN.test(text)
}

export function detectProposalModePromptHint(input: string): boolean {
  const text = input.trim()
  return (
    !!text &&
    PROPOSAL_MODE_HINT_PATTERN.test(text) &&
    !PROPOSAL_MODE_NEGATION_PATTERN.test(text)
  )
}

export function detectGoalModePromptHint(input: string): boolean {
  const text = input.trim()
  return !!text && GOAL_MODE_HINT_PATTERN.test(text) && !GOAL_MODE_NEGATION_PATTERN.test(text)
}

export function shouldRequestGoalModePreflight({
  input,
  goalMode,
  enabled,
}: {
  input: string
  goalMode: boolean
  enabled: boolean
}): boolean {
  return enabled && !goalMode && detectGoalModePromptHint(input)
}
