import { useEffect, useRef, useState } from 'react'

import type { AppLocale, ChatMessage } from '@velaros/core/types'
import type { HtmlArtifactRepairRequest, HtmlArtifactRuntimeError } from '@velaros/html-artifacts'

import { useEventListener, useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'

import { type ChatComposerSubmission, type ChatRuntimeState } from '../runtime/models/chatTypes'

import {
  commitHtmlArtifactRepairDispatch,
  createHtmlArtifactRepairSchedulerState,
  enqueueHtmlArtifactProtocolDiagnostics,
  enqueueHtmlArtifactRepairError,
  type HtmlArtifactRepairSchedulerState,
  resolveNextHtmlArtifactRepair,
  selectRecentHtmlArtifactDiagnosticMessages,
} from './htmlArtifactRepairBridge.pure'

const HtmlArtifactRepairEventName = 'velaros:widget-error'

interface UseHtmlArtifactRepairBridgeOptions {
  clearPreflightNotice: () => void
  isStreaming: boolean
  locale: AppLocale
  messages: readonly ChatMessage[]
  runtimeStatus: ChatRuntimeState['status']
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  validateBeforeSend: () => Promise<boolean>
}

function readOptionalText(value: unknown): string | undefined {
  return isNonBlankString(value) ? value.trim() : undefined
}

function readRepairError(event: Event): Nullable<Parameters<typeof enqueueHtmlArtifactRepairError>[1]> {
  if (!(event instanceof CustomEvent) || !isObject(event.detail)) return null

  const detail = event.detail as Record<string, unknown>
  const message = readOptionalText(detail.message)
  if (!message) return null

  return {
    artifactId: readOptionalText(detail.artifactId),
    message,
    patchId: readOptionalText(detail.patchId),
    patchType: readOptionalText(detail.patchType) as HtmlArtifactRuntimeError['patchType'],
    phase: readOptionalText(detail.phase) as HtmlArtifactRuntimeError['phase'],
    protocolText: readOptionalText(detail.protocolText),
    title: readOptionalText(detail.title),
  }
}

export function useHtmlArtifactRepairBridge({
  clearPreflightNotice,
  isStreaming,
  locale,
  messages,
  runtimeStatus,
  sendMessage,
  validateBeforeSend,
}: UseHtmlArtifactRepairBridgeOptions): void {
  const [schedulerState, setSchedulerState] = useState<HtmlArtifactRepairSchedulerState>(() =>
    createHtmlArtifactRepairSchedulerState()
  )
  const [repairDispatchRevision, setRepairDispatchRevision] = useState(0)
  const inFlightRepairArtifactIdsRef = useRef(new Set<string>())
  const {
    completeIfActive,
    isActive,
    start,
  } = useMonotonicAsyncRequest()

  const clearPreflightNoticeLatest = useLatest(clearPreflightNotice)
  const localeLatest = useLatest(locale)
  const sendMessageLatest = useLatest(sendMessage)
  const validateBeforeSendLatest = useLatest(validateBeforeSend)

  const submitRepairRequest = useMemoizedFn(
    async (request: HtmlArtifactRepairRequest): Promise<boolean> => {
      const generation = start()

      try {
        const baseSubmission = await buildComposerMessage(request.prompt, [], localeLatest.current)

        if (!isActive(generation)) return false

        const canProceed = await validateBeforeSendLatest.current()

        if (!isActive(generation) || !canProceed) return false

        clearPreflightNoticeLatest.current()
        await sendMessageLatest.current({
          ...baseSubmission,
          goalMode: false,
          isGuidance: true,
          orchestratorMode: 'off',
          promptFeatures: ['html-artifact'],
          selectedSkillIds: [],
        })
        return true
      } finally {
        completeIfActive(generation)
      }
    }
  )

  const handleRepairError = useMemoizedFn((event: Event): void => {
    const error = readRepairError(event)
    if (!error) return

    setSchedulerState((current) => enqueueHtmlArtifactRepairError(current, error))
  })

  useEventListener(HtmlArtifactRepairEventName, handleRepairError)

  useEffect(() => {
    const diagnosticMessages = selectRecentHtmlArtifactDiagnosticMessages(messages)
    if (diagnosticMessages.isEmpty) return

    setSchedulerState((current) =>
      enqueueHtmlArtifactProtocolDiagnostics(current, diagnosticMessages)
    )
  }, [messages])

  useEffect(() => {
    if (inFlightRepairArtifactIdsRef.current.size > 0) return

    const resolved = resolveNextHtmlArtifactRepair(schedulerState, {
      inFlightArtifactIds: [...inFlightRepairArtifactIdsRef.current],
      isStreaming,
      messages,
      runtimeStatus,
    })
    const request = resolved.request

    if (!request) return

    const artifactId = request.artifactId
    if (inFlightRepairArtifactIdsRef.current.has(artifactId)) return

    inFlightRepairArtifactIdsRef.current.add(artifactId)
    setSchedulerState((current) => commitHtmlArtifactRepairDispatch(current, resolved))

    void submitRepairRequest(request)
      .catch(() => {
        // 修复是尽力清理；失败的清理轮次不能无限重试。
      })
      .finally(() => {
        inFlightRepairArtifactIdsRef.current.delete(artifactId)
        setRepairDispatchRevision((value) => value + 1)
      })
  }, [isStreaming, messages, repairDispatchRevision, runtimeStatus, schedulerState, submitRepairRequest])
}
