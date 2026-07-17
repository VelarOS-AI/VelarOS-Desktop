import { type ReactElement, useCallback, useEffect, useState } from 'react'

import { useMemoizedFn } from '@hooks/generic'
import { useWorkbenchPageContext } from '@/features/workbench/WorkbenchPageModelContext'

import { markTourFinished } from '../model/tourProgressStore'
import type { TourStepDefinition } from '../model/tourTypes'
import {
  consumeWorkbenchTourContinuation,
  requestMainTourContinuation,
} from '../model/workbenchTourContinuation'
import { buildWorkbenchTourSteps } from '../model/workbenchTourSteps'
import { NewUserTour } from '../tours/newUserTour'

import { TourOverlay } from './TourOverlay'

interface WorkbenchTourContinuationHostProps {
  projectRoot: string
}

export function WorkbenchTourContinuationHost({
  projectRoot,
}: WorkbenchTourContinuationHostProps): Nullable<ReactElement> {
  const { surface } = useWorkbenchPageContext()
  const [running, setRunning] = useState(false)
  const [steps, setSteps] = useState<readonly TourStepDefinition[]>([])
  const [stepIndex, setStepIndex] = useState(0)
  const step = running ? steps[stepIndex] : null
  const prepareChatLayout = useMemoizedFn((): void => {
    surface.collapseCommandPanel()
    surface.openRightTool('chat')
  })

  useEffect(() => {
    const consume = (): void => {
      const continuation = consumeWorkbenchTourContinuation(projectRoot)
      if (!continuation) return
      prepareChatLayout()
      setSteps(buildWorkbenchTourSteps(continuation.projectSource))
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
      requestMainTourContinuation('sidebar-pages')
    } else {
      markTourFinished(NewUserTour, status)
    }
    setRunning(false)
    // 这个独立 Workbench 窗口由主引导临时打开；接力状态落盘后立即关闭，主窗口会
    // 从 sidebar-pages 继续，不让用户手动清理演示窗口。
    window.close()
  }, [])
  const advance = useCallback((): void => {
    if (stepIndex + 1 < steps.length) {
      setStepIndex(stepIndex + 1)
      return
    }
    finish('completed')
  }, [finish, stepIndex, steps.length])
  const retreat = useCallback((): void => {
    const targetIndex = step?.retreatTargetStepId
      ? steps.findIndex((candidate) => candidate.id === step.retreatTargetStepId)
      : -1
    setStepIndex((currentIndex) =>
      targetIndex >= 0 && targetIndex < currentIndex ? targetIndex : Math.max(0, currentIndex - 1)
    )
  }, [step, steps])
  const goToStep = useCallback(
    (targetStepId?: string): void => {
      if (targetStepId) {
        const targetIndex = steps.findIndex((candidate) => candidate.id === targetStepId)
        if (targetIndex >= 0) {
          setStepIndex(targetIndex)
          return
        }
      }
      advance()
    },
    [advance, steps]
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
      totalSteps={steps.length}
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
