import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { OnboardingProjectSource } from '@utils/onboarding/onboardingInteractionEvents'

import {
  buildNewUserComposerPreparationSteps,
  buildNewUserResponseDetailSteps,
  NewUserEmptyProjectTopicChoices,
  NewUserExistingProjectTopicChoices,
} from '../tours/newUserTour'

import type { TourStepDefinition } from './tourTypes'

/** Workbench 接力步骤按项目来源生成：空项目不推荐 CodeGraph，也不展示读取旧代码的任务卡。 */
export function buildWorkbenchTourSteps(
  projectSource: OnboardingProjectSource
): readonly TourStepDefinition[] {
  const topicChoices =
    projectSource === 'new' ? NewUserEmptyProjectTopicChoices : NewUserExistingProjectTopicChoices

  return [
    ...(projectSource === 'existing'
      ? ([
          {
            id: 'workbench-codegraph-choice',
            anchorId: 'workbench-codegraph-choice',
            titleKey: 'tour.workbenchCodeGraphChoiceTitle',
            bodyKey: 'tour.workbenchCodeGraphChoiceBody',
            hintKey: 'tour.workbenchCodeGraphChoiceHint',
            placement: 'top',
            missingAnchor: 'skip',
            anchorTimeoutMs: 4_000,
            skipTargetStepId: 'workbench-overview',
            advance: { kind: 'event', event: 'workbench-codegraph-decided' },
          },
        ] satisfies readonly TourStepDefinition[])
      : []),
    {
      id: 'workbench-overview',
      anchorId: 'workbench-overview',
      titleKey: 'tour.workbenchOverviewTitle',
      bodyKey: 'tour.workbenchOverviewBody',
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'workbench-files',
      anchorId: 'workbench-file-tree',
      titleKey: 'tour.workbenchFilesTitle',
      bodyKey: 'tour.workbenchFilesBody',
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'workbench-editor',
      anchorId: 'workbench-editor',
      titleKey: 'tour.workbenchEditorTitle',
      bodyKey: 'tour.workbenchEditorBody',
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'workbench-bottom-tools',
      anchorId: 'workbench-bottom-tools',
      titleKey: 'tour.workbenchBottomToolsTitle',
      bodyKey: 'tour.workbenchBottomToolsBody',
      hintKey: 'tour.workbenchBottomToolsHint',
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'workbench-ai-controls',
    },
    {
      id: 'workbench-command-panel',
      anchorId: 'workbench-command-panel',
      titleKey: 'tour.workbenchCommandPanelTitle',
      bodyKey: 'tour.workbenchCommandPanelBody',
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'workbench-ai-controls',
      anchorId: 'workbench-ai-controls',
      titleKey: 'tour.workbenchAiTitle',
      bodyKey: 'tour.workbenchAiBody',
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'workbench-project-topic',
      titleKey: 'tour.projectTopicTitle',
      bodyKey: 'tour.topicChoiceBody',
      content: 'topic-choice',
      topicChoices,
      topicChoiceWorkspace: WorkspaceSpaceKind.Project,
      advance: { kind: 'anchor-click' },
    },
    ...buildNewUserComposerPreparationSteps('workbench-project'),
    {
      id: 'workbench-project-send',
      anchorId: 'chat-composer',
      titleKey: 'tour.topicSendTitle',
      bodyKey: 'tour.topicSendBody',
      hintKey: 'tour.topicSendHint',
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'chat-turn-started' },
      allowSkipStep: true,
      skipTargetStepId: 'workbench-finish',
      retreatTargetStepId: 'workbench-project-model-menu-open',
    },
    {
      id: 'workbench-project-output',
      anchorId: 'chat-output',
      titleKey: 'tour.chatOutputTitle',
      bodyKey: 'tour.chatOutputBody',
      hintKey: 'tour.chatOutputHint',
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'chat-turn-completed' },
      allowSkipStep: true,
      skipTargetStepId: 'workbench-finish',
      retreatTargetStepId: 'workbench-project-topic',
    },
    ...buildNewUserResponseDetailSteps('workbench-project'),
    {
      id: 'workbench-project-followup',
      titleKey: 'tour.chatFollowupTitle',
      bodyKey: 'tour.chatFollowupBody',
      hintKey: 'tour.chatFollowupHint',
      content: 'chat-followup-choice',
      followupTargetStepId: 'workbench-project-free-chat',
      followupNextStepId: 'workbench-finish',
      retreatTargetStepId: 'workbench-project-topic',
      advance: { kind: 'anchor-click' },
    },
    {
      id: 'workbench-project-free-chat',
      anchorId: 'chat-conversation',
      titleKey: 'tour.chatFreeConversationTitle',
      bodyKey: 'tour.chatFreeConversationBody',
      ctaKey: 'tour.chatContinueTour',
      placement: 'auto',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      retreatTargetStepId: 'workbench-project-followup',
    },
    {
      id: 'workbench-finish',
      titleKey: 'tour.workbenchFinishTitle',
      bodyKey: 'tour.workbenchFinishBody',
      ctaKey: 'tour.finishCta',
      advance: { kind: 'next' },
    },
  ]
}
