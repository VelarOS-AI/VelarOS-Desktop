import type { TourDefinition } from '../model/tourTypes'

/** 首次启动只介绍 Desktop 区别于普通聊天软件的产品机制。 */
export const NewUserTour: TourDefinition = {
  id: 'new-user',
  version: 45,
  steps: [
    {
      id: 'welcome',
      titleKey: 'tour.welcomeTitle',
      bodyKey: 'tour.quickWelcomeBody',
      ctaKey: 'tour.welcomeCta',
      advance: { kind: 'next' },
    },
    {
      id: 'workspace-groups',
      titleKey: 'tour.quickWorkspaceTitle',
      bodyKey: 'tour.quickWorkspaceBody',
      location: { page: 'chat' },
      advance: { kind: 'next' },
    },
    {
      id: 'background-work',
      titleKey: 'tour.quickTasksTitle',
      bodyKey: 'tour.quickTasksBody',
      anchorId: 'background-task-list',
      location: { page: 'tasks' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'model-setup',
      titleKey: 'tour.quickModelTitle',
      bodyKey: 'tour.quickModelBody',
      anchorId: 'model-provider-card',
      location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'plugins',
      titleKey: 'tour.quickPluginTitle',
      bodyKey: 'tour.quickPluginBody',
      anchorId: 'plugin-marketplace-options',
      location: { page: 'settings', settingsTab: 'plugins' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'mods',
      titleKey: 'tour.quickModTitle',
      bodyKey: 'tour.quickModBody',
      ctaKey: 'tour.finishCta',
      location: { page: 'mods' },
      advance: { kind: 'next' },
    },
  ],
}
