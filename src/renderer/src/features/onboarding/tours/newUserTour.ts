import { OnboardingSidebarPageSelectedEventName } from '@/utils/onboardingInteractionEvents'

import type { TourDefinition } from '../model/tourTypes'

/** 首次启动只介绍 Desktop 区别于普通聊天软件的产品机制。 */
export const NewUserTour: TourDefinition = {
  id: 'new-user',
  version: 52,
  stages: [
    {
      id: 'model',
      titleKey: 'tour.stageModelTitle',
      bodyKey: 'tour.stageModelBody',
      stepIds: ['open-settings', 'model-setup'],
    },
    {
      id: 'community',
      titleKey: 'tour.stageCommunityTitle',
      bodyKey: 'tour.stageCommunityBody',
      stepIds: ['profile-feedback', 'profile-invite'],
    },
  ],
  steps: [
    {
      id: 'welcome',
      titleKey: 'tour.welcomeTitle',
      bodyKey: 'tour.stageMenuBody',
      stageMenu: true,
      advance: { kind: 'next' },
    },
    {
      id: 'open-settings',
      stageId: 'model',
      titleKey: 'tour.openSettingsTitle',
      bodyKey: 'tour.openSettingsBody',
      ctaKey: 'tour.doLaterCta',
      anchorId: 'sidebar-nav-settings',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: {
        kind: 'event',
        eventName: OnboardingSidebarPageSelectedEventName,
        detailMatches: { page: 'settings' },
      },
    },
    {
      id: 'model-setup',
      stageId: 'model',
      titleKey: 'tour.quickModelTitle',
      bodyKey: 'tour.quickModelBody',
      anchorId: 'model-provider-card',
      location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'profile-feedback',
      stageId: 'community',
      titleKey: 'tour.profileFeedbackTitle',
      bodyKey: 'tour.profileFeedbackBody',
      anchorId: 'profile-feedback',
      location: { page: 'profile' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'profile-invite',
      stageId: 'community',
      titleKey: 'tour.profileInviteTitle',
      bodyKey: 'tour.profileInviteBody',
      anchorId: 'profile-invite',
      location: { page: 'profile' },
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
  ],
}
