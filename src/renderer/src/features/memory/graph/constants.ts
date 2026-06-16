import type { MemoryGraphCategory } from './memoryGraphCategory'
import type { RelType } from './types'

export const MED_K = 1.1

export const REL_META: Record<RelType, { label: string; color: string; dash: string }> = {
  belongs_to: { label: '归属', color: '#7C3AED', dash: '' },
  collaborates: { label: '协作', color: '#BE3455', dash: '' },
  uses_tool: { label: '同源', color: '#B7791F', dash: '5 3' },
  communicates: { label: '语义', color: '#8B3FB8', dash: '2 3' },
  creates: { label: '沉淀', color: '#A16207', dash: '' },
  leads: { label: '主导', color: '#9F1239', dash: '' },
  influences: { label: '影响', color: '#57534E', dash: '8 3' },
  associates: { label: '相似', color: '#8A8781', dash: '3 3' },
}

/** SVG 必须使用实色 hex；CSS 变量在 D3 填充里无效。 */
export const CAT_META: Record<MemoryGraphCategory, { label: string; color: string }> = {
  project: { label: '项目', color: '#7C3AED' },
  about: { label: '关于我', color: '#BE3455' },
  task: { label: '任务', color: '#B7791F' },
  session: { label: '会话', color: '#57534E' },
}

export const GRAPH_CATEGORY_ORDER: MemoryGraphCategory[] = [
  'project',
  'about',
  'task',
  'session',
]

export const FALLBACK_COLOR = '#8A8781'

export const SUPER: Record<string, { name: string; cats: string[] }> = {
  project: { name: '项目', cats: ['project'] },
  about: { name: '关于我', cats: ['about'] },
  task: { name: '任务', cats: ['task'] },
  session: { name: '会话', cats: ['session'] },
}

export const catColor = (cat: string): string => CAT_META[cat as MemoryGraphCategory]?.color ?? FALLBACK_COLOR

export const catLabel = (cat: string): string =>
  CAT_META[cat as MemoryGraphCategory]?.label ?? cat

export function superOf(cat: string): string {
  for (const [key, value] of Object.entries(SUPER)) {
    if (value.cats.includes(cat)) return key
  }

  return `solo_${cat}`
}

export function superName(key: string): string {
  return SUPER[key]?.name ?? catLabel(key.replace('solo_', ''))
}
