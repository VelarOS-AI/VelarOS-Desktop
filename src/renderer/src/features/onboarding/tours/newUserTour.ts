import type { DesktopFeatureCatalog } from '@velaros/ipc'
import { OnboardingSidebarPageSelectedEventName } from '@/utils/onboardingInteractionEvents'
import {
  bindingVisibility,
  DesktopFeatureIds,
  hasEnabledFeature,
  isFeatureEnabled,
} from '@/features/features/featureAvailability'

import type { TourDefinition, TourStepDefinition } from '../model/tourTypes'

/** 首装规格决定介绍重点，是否展示具体入口由当前目录决定。 */
export function createNewUserTour(
  profile: DesktopFeatureCatalog['profile'] | undefined,
  features: DesktopFeatureCatalog['features']
): TourDefinition {
  const people = features.find((item) => item.id === DesktopFeatureIds.people)
  const computer = features.find((item) => item.id === DesktopFeatureIds.computer)
  const bindings = bindingVisibility(features)
  const catalog = { page: 'settings', settingsTab: 'features' } as const
  const work = { page: 'chat' } as const
  const steps: TourStepDefinition[] = [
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
      id: 'custom-address',
      stageId: 'model',
      titleKey: 'tour.customAddressTitle',
      bodyKey: 'tour.customAddressBody',
      anchorId: 'model-provider-card',
      location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },

    {
      id: 'feature-center',
      stageId: 'features',
      titleKey: 'tour.featureCenterTitle',
      bodyKey:
        profile === 'pro'
          ? 'tour.proPluginsBody'
          : profile === 'lite'
            ? 'tour.litePluginsBody'
            : 'tour.featureCenterBody',
      location: catalog,
      anchorId: features.length ? 'feature-filters' : 'settings-tab-features',
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
  ]
  if (people)
    steps.push({
      id: 'feature-people',
      stageId: 'features',
      titleKey: 'tour.peoplePluginTitle',
      bodyKey: isFeatureEnabled(people) ? 'tour.peoplePluginBody' : 'tour.enablePeopleBody',
      location: catalog,
      anchorId: 'feature-people',
      placement: 'auto',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    })
  if (computer)
    steps.push({
      id: 'feature-computer',
      stageId: 'features',
      titleKey: 'tour.computerPluginTitle',
      bodyKey: !computer.installed
        ? 'tour.installComputerBody'
        : isFeatureEnabled(computer)
          ? 'tour.useComputerBody'
          : 'tour.enableComputerBody',
      location: catalog,
      anchorId: 'feature-computer',
      placement: 'auto',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    })
  if (bindings.people)
    steps.push({
      id: 'talent-library',
      stageId: 'features',
      titleKey: 'tour.talentLibraryTitle',
      bodyKey: 'tour.talentLibraryBody',
      location: { page: 'teams' },
      anchorId: 'talent-library',
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    })
  if (features.some((item) => isFeatureEnabled(item) && item.generation))
    steps.push({
      id: 'feature-chat',
      stageId: 'features',
      titleKey: 'tour.choosePluginTitle',
      bodyKey: 'tour.choosePluginBody',
      location: work,
      anchorId: 'chat-composer',
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    })
  steps.push({
    id: 'open-chat',
    stageId: 'workspace',
    titleKey: 'tour.openChatTitle',
    bodyKey: 'tour.openChatBody',
    location: work,
    anchorId: 'chat-composer',
    placement: 'top',
    missingAnchor: 'center',
    advance: { kind: 'next' },
  })
  if (bindings.any)
    steps.push({
      id: 'workbench-tools',
      stageId: 'workspace',
      titleKey: 'tour.workspaceIslandTitle',
      bodyKey:
        bindings.people && bindings.project
          ? 'tour.workspaceIslandBody'
          : bindings.people
            ? 'tour.bindPersonBody'
            : 'tour.bindProjectBody',
      location: work,
      anchorId: 'workbench-tools',
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    })
  steps.push({
    id: 'workbench-actions',
    stageId: 'workspace',
    titleKey: 'tour.workspaceActionsTitle',
    bodyKey: hasEnabledFeature(features, DesktopFeatureIds.browser)
      ? 'tour.workspaceBrowserBody'
      : 'tour.workspaceActionsBody',
    location: work,
    anchorId: 'workbench-actions',
    placement: 'bottom',
    missingAnchor: 'center',
    advance: { kind: 'next' },
  })
  if (hasEnabledFeature(features, DesktopFeatureIds.tasks))
    steps.push({
      id: 'scheduled-tasks',
      stageId: 'workspace',
      titleKey: 'tour.tasksTitle',
      bodyKey: 'tour.tasksBody',
      location: { page: 'tasks' },
      anchorId: 'new-scheduled-task',
      placement: 'auto',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    })
  if (hasEnabledFeature(features, DesktopFeatureIds.feedback))
    steps.push({
      id: 'profile-feedback',
      stageId: 'community',
      titleKey: 'tour.profileFeedbackTitle',
      bodyKey: 'tour.profileFeedbackBody',
      anchorId: 'profile-feedback',
      location: { page: 'profile' },
      placement: 'left',
      missingAnchor: 'skip',
      advance: { kind: 'next' },
    })
  steps.push({
    id: 'profile-invite',
    stageId: 'community',
    titleKey: 'tour.profileInviteTitle',
    bodyKey: 'tour.profileInviteBody',
    anchorId: 'profile-invite',
    location: { page: 'profile' },
    placement: 'bottom',
    missingAnchor: 'center',
    advance: { kind: 'next' },
  })
  const ids = (stage: string) =>
    steps.filter((step) => step.stageId === stage).map((step) => step.id)
  return {
    id: 'new-user',
    version: 59,
    steps,
    stages: [
      {
        id: 'model',
        titleKey: 'tour.stageModelTitle',
        bodyKey: 'tour.stageModelBody',
        stepIds: ids('model'),
      },
      {
        id: 'features',
        titleKey: 'tour.stageFeaturesTitle',
        bodyKey: 'tour.stageFeaturesBody',
        stepIds: ids('features'),
      },
      {
        id: 'workspace',
        titleKey: 'tour.stageWorkspaceTitle',
        bodyKey: 'tour.stageWorkspaceBody',
        stepIds: ids('workspace'),
      },
      {
        id: 'community',
        titleKey: 'tour.stageCommunityTitle',
        bodyKey: hasEnabledFeature(features, DesktopFeatureIds.feedback)
          ? 'tour.stageCommunityBody'
          : 'tour.profileInviteBody',
        stepIds: ids('community'),
      },
    ],
  }
}

export const NewUserTour = createNewUserTour(undefined, [])
