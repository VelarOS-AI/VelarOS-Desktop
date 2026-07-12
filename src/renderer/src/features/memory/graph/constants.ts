import type { MemoryGraphCategory } from './memoryGraphCategory'
import type { RelType } from './types'

export const MED_K = 1.1

export const REL_META: Record<RelType, { label: string; color: string; dash: string }> = {
  belongs_to: { label: '归属', color: '#343434', dash: '' },
  collaborates: { label: '协作', color: '#71808D', dash: '' },
  uses_tool: { label: '同源', color: '#9B8568', dash: '5 3' },
  communicates: { label: '语义', color: '#71808D', dash: '2 3' },
  creates: { label: '沉淀', color: '#9B8568', dash: '' },
  leads: { label: '主导', color: '#343434', dash: '' },
  influences: { label: '影响', color: '#676767', dash: '8 3' },
  associates: { label: '相似', color: '#7D776F', dash: '3 3' },
}

/** SVG 必须使用实色 hex；CSS 变量在 D3 填充里无效。 */
export const CAT_META: Record<MemoryGraphCategory, { label: string; color: string }> = {
  fact: { label: '事实', color: '#343434' },
  about: { label: '关于我', color: '#71808D' },
  procedure: { label: '流程', color: '#9B8568' },
}

export const GRAPH_CATEGORY_ORDER: MemoryGraphCategory[] = [
  'fact',
  'about',
  'procedure',
]

export const FALLBACK_COLOR = '#7D776F'

export const SUPER: Record<string, { name: string; cats: string[] }> = {
  fact: { name: '事实', cats: ['fact'] },
  about: { name: '关于我', cats: ['about'] },
  procedure: { name: '流程', cats: ['procedure'] },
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
