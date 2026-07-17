import { type ReactElement, useCallback, useEffect, useState } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { useMemoizedFn } from '@hooks/generic'
import { useWorkbenchPageContext } from '@/features/workbench/WorkbenchPageModelContext'

import { markTourFinished } from '../model/tourProgressStore'
import type { TourStepDefinition } from '../model/tourTypes'
import {
  consumeWorkbenchTourContinuation,
  requestMainTourContinuation,
} from '../model/workbenchTourContinuation'
import {
  buildNewUserComposerPreparationSteps,
  buildNewUserResponseDetailSteps,
  NewUserProjectTopicChoices,
  NewUserTour,
} from '../tours/newUserTour'

import { TourOverlay } from './TourOverlay'

const WorkbenchTourSteps: readonly TourStepDefinition[] = [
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
    topicChoices: NewUserProjectTopicChoices,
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

interface WorkbenchTourContinuationHostProps {
  projectRoot: string
}

export function WorkbenchTourContinuationHost({
  projectRoot,
}: WorkbenchTourContinuationHostProps): Nullable<ReactElement> {
  const { surface } = useWorkbenchPageContext()
  const [running, setRunning] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const step = running ? WorkbenchTourSteps[stepIndex] : null
  const prepareChatLayout = useMemoizedFn((): void => {
    surface.collapseCommandPanel()
    surface.openRightTool('chat')
  })

  useEffect(() => {
    const consume = (): void => {
      if (!consumeWorkbenchTourContinuation(projectRoot)) return
      prepareChatLayout()
      setStepIndex(0)
      setRunning(true)
    }

    consume()
    window.addEventListener('storage', consume)
    return () => window.removeEventListener('storage', consume)
  }, [projectRoot, prepareChatLayout])

  // 进入 AI 与聊天演示阶段时强制收起底部面板并保持右侧聊天展开，避免输入框被覆盖。
  useEffect(() => {
    if (!running || !step) return
    if (step.id !== 'workbench-ai-controls' && !step.id.startsWith('workbench-project-')) return
    prepareChatLayout()
  }, [running, step, prepareChatLayout, surface.activeRightTool, surface.isCommandPanelCollapsed])

  const finish = useCallback((status: 'completed' | 'skipped'): void => {
    if (status === 'completed') {
      requestMainTourContinuation('workspace-spaces')
    } else {
      markTourFinished(NewUserTour, status)
    }
    setRunning(false)
  }, [])
  const advance = useCallback((): void => {
    if (stepIndex + 1 < WorkbenchTourSteps.length) {
      setStepIndex(stepIndex + 1)
      return
    }
    finish('completed')
  }, [finish, stepIndex])
  const retreat = useCallback((): void => {
    const targetIndex = step?.retreatTargetStepId
      ? WorkbenchTourSteps.findIndex((candidate) => candidate.id === step.retreatTargetStepId)
      : -1
    setStepIndex((currentIndex) =>
      targetIndex >= 0 && targetIndex < currentIndex ? targetIndex : Math.max(0, currentIndex - 1)
    )
  }, [step])
  const goToStep = useCallback(
    (targetStepId?: string): void => {
      if (targetStepId) {
        const targetIndex = WorkbenchTourSteps.findIndex(
          (candidate) => candidate.id === targetStepId
        )
        if (targetIndex >= 0) {
          setStepIndex(targetIndex)
          return
        }
      }
      advance()
    },
    [advance]
  )

  useEffect(() => {
    if (!running || !step || step.advance.kind !== 'event') return
    const source = NewUserTour.eventSources?.[step.advance.event]
    if (!source) {
      advance()
      return
    }

    let done = false
    const cleanup = source(() => {
      if (done) return
      done = true
      advance()
    })
    return () => {
      done = true
      cleanup()
    }
  }, [running, step, advance])

  if (!running) return null
  if (!step) return null

  return (
    <TourOverlay
      key={step.id}
      step={step}
      stepNumber={stepIndex + 1}
      totalSteps={WorkbenchTourSteps.length}
      onAdvance={advance}
      onSkipStep={goToStep}
      onRetreat={retreat}
      onSkipTour={() => finish('skipped')}
      onEnsureLocation={() => undefined}
      onChatFollowupChoice={(choice, targetStepId) => {
        goToStep(targetStepId)
      }}
    />
  )
}
