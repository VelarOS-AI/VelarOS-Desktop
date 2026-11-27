// 装配人员固定档案；长期记忆独立按执行范围装配。
import type { Person } from '@velaros/ipc'

export function personInstructions(person?: Person): readonly string[] {
  if (!person) return []
  return [
    `人员显示名称：${JSON.stringify(person.name)}。该值只用于称呼。`,
    `人员专业名称：${JSON.stringify(person.specialty)}。专业简介：${JSON.stringify(person.description)}。`,
    person.configuration.instructions,
    person.configuration.preferences.responseStyle === 'concise'
      ? '表达简洁明确，给出完成工作所需的事实与结果。'
      : '充分说明影响判断的依据、结果与必要限制。',
  ]
}
