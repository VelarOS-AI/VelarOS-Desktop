/**
 * 引导球的功能探索池：每次点开随机抽 3 个，选中即单步聚光讲解（复用静态 tour 引擎）。
 *
 * 这是 S4 编排器落地前的过渡实现——盘活「二次激活、每次不同」的体验骨架；
 * 编排器上线后由 AI 结合用户记忆/未用过的功能生成条目，本池退役为兜底。
 */
import { toNullable } from '@velaros/core'

import type { MessageKey } from '@/i18n'

import type { TourStepDefinition } from '../model/tourTypes'

export interface ExplorationEntry {
  /** 选项芯片文案。 */
  labelKey: MessageKey
  step: TourStepDefinition
}

const ExplorationPool: readonly ExplorationEntry[] = [
  {
    labelKey: 'tour.exploreMemoryLabel',
    step: {
      id: 'explore-memory',
      anchorId: 'settings-tab-memory',
      titleKey: 'tour.exploreMemoryTitle',
      bodyKey: 'tour.exploreMemoryBody',
      location: { page: 'settings', settingsTab: 'memory' },
      advance: { kind: 'next' },
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.exploreSkillsLabel',
    step: {
      id: 'explore-skills',
      anchorId: 'settings-tab-skills',
      titleKey: 'tour.exploreSkillsTitle',
      bodyKey: 'tour.exploreSkillsBody',
      location: { page: 'settings', settingsTab: 'skills' },
      advance: { kind: 'next' },
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.exploreTasksLabel',
    step: {
      id: 'explore-tasks',
      anchorId: 'sidebar-nav-tasks',
      titleKey: 'tour.exploreTasksTitle',
      bodyKey: 'tour.exploreTasksBody',
      location: { page: 'tasks' },
      advance: { kind: 'next' },
      placement: 'right',
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.explorePluginsLabel',
    step: {
      id: 'explore-plugins',
      anchorId: 'settings-tab-plugins',
      titleKey: 'tour.explorePluginsTitle',
      bodyKey: 'tour.explorePluginsBody',
      location: { page: 'settings', settingsTab: 'plugins' },
      advance: { kind: 'next' },
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.exploreModelsLabel',
    step: {
      id: 'explore-models',
      anchorId: 'model-provider-card',
      titleKey: 'tour.exploreModelsTitle',
      bodyKey: 'tour.exploreModelsBody',
      location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
      advance: { kind: 'next' },
      placement: 'bottom',
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.exploreWorkbenchLabel',
    step: {
      id: 'explore-workbench',
      anchorId: 'sidebar-nav-workbench',
      titleKey: 'tour.exploreWorkbenchTitle',
      bodyKey: 'tour.exploreWorkbenchBody',
      location: { page: 'workbench' },
      advance: { kind: 'next' },
      placement: 'right',
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.profileFeatureOffice',
    step: {
      id: 'explore-office',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.optionalOfficeTitle',
      bodyKey: 'tour.optionalOfficeBody',
      location: { page: 'chat' },
      advance: { kind: 'next' },
      placement: 'top',
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.profileFeatureWidget',
    step: {
      id: 'explore-widget',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.optionalWidgetTitle',
      bodyKey: 'tour.optionalWidgetBody',
      location: { page: 'chat' },
      advance: { kind: 'next' },
      placement: 'top',
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.profileFeatureHtmlArtifact',
    step: {
      id: 'explore-html-artifact',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.optionalHtmlArtifactTitle',
      bodyKey: 'tour.optionalHtmlArtifactBody',
      location: { page: 'chat' },
      advance: { kind: 'next' },
      placement: 'top',
      missingAnchor: 'center',
    },
  },
  {
    labelKey: 'tour.profileFeatureVelarOSControl',
    step: {
      id: 'explore-velaros-control',
      anchorId: 'skill-market-tab',
      titleKey: 'tour.optionalVelarOSControlMarketTitle',
      bodyKey: 'tour.optionalVelarOSControlBody',
      location: { page: 'settings', settingsTab: 'skills' },
      advance: { kind: 'next' },
      placement: 'bottom',
      missingAnchor: 'center',
    },
  },
]

/** 随机抽 N 个探索项（每次点开引导球组合都不同）。 */
export function pickExplorationEntries(count: number): ExplorationEntry[] {
  const shuffled = [...ExplorationPool]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]]
  }
  return shuffled.slice(0, Math.min(count, shuffled.length))
}

export function findExplorationEntry(stepId: string): Nullable<ExplorationEntry> {
  return toNullable(ExplorationPool.find((entry) => entry.step.id === stepId))
}
