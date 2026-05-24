const PLAN_MODE_HINT_PATTERN = /计划|规划|\bplans?\b|\bplanning\b/i
const PLAN_MODE_NEGATION_PATTERN =
  /(不要|别|无需|不需要|不用|别用|不要用).{0,12}(计划|规划)|\b(no|without|dont|don't|do not|skip|avoid)\b.{0,24}\b(plans?|planning)\b/i

export function detectPlanModePromptHint(input: string): boolean {
  const text = input.trim()
  return !!text && PLAN_MODE_HINT_PATTERN.test(text) && !PLAN_MODE_NEGATION_PATTERN.test(text)
}
