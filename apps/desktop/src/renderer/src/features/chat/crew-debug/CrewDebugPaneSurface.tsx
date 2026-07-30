// 域：crew 调试面的**渲染层**（零业务判断：状态全部来自 `buildCrewDebugPaneState` 的纯投影）。
//
// **`data-crew-debug-*` 属性是对外契约，不是样式钩子**：agent-lab 与 hooks 自驱测试按这些属性定位与断言
// （选择实例/运行/信封、读计数、点重试与停止）。改名 = 悄悄弄坏一批电池，改前先搜测试侧引用。
// 这也是本文件几乎不带 className 的原因——它是**诊断投影**，不是产品界面。
//
// **动作全部是可选回调**：没传 `onXxx` 就不渲染对应按钮（只读查看档），不做 disabled 假按钮——
// 「按钮在但点了没反应」在诊断面里比「按钮不在」更误导。
import { ArrowClockwiseIcon, StopCircleIcon } from '@phosphor-icons/react'
import { isEmpty,isPresent } from '@velaros-ai/core'
import type { ReactElement, ReactNode } from 'react'

import { useI18n } from '@/i18n'

import {
  buildCrewDebugPaneState,
  type CrewDebugRunDetailHandoff,
} from './buildCrewDebugPaneState.pure'
import type { CrewDebugScope, CrewDebugSnapshot } from './crewDebugTypes'

interface CrewDebugPaneSurfaceProps {
  snapshot: CrewDebugSnapshot
  renderRunDetail?: (detail: CrewDebugRunDetailHandoff) => ReactNode
  onSelectScope?: (scope: CrewDebugScope) => void | Promise<unknown>
  onDownloadPackage?: () => void | Promise<unknown>
  onRecoverSession?: () => void | Promise<unknown>
  onClearSession?: () => void | Promise<unknown>
  onRetryEnvelope?: (envelopeId: string) => void | Promise<unknown>
  onStopInstance?: (instanceId: string) => void | Promise<unknown>
  stoppingInstanceIds?: readonly string[]
  retryingEnvelopeIds?: readonly string[]
  recoveringSession?: boolean
  clearingSession?: boolean
}

function isRetryableEnvelopeStatus(status: string): boolean {
  return (
    status === 'failed' || status === 'timeout' || status === 'rejected' || status === 'cancelled'
  )
}

function CrewDebugPaneSurface({
  snapshot,
  renderRunDetail,
  onSelectScope,
  onDownloadPackage,
  onRecoverSession,
  onClearSession,
  onRetryEnvelope,
  onStopInstance,
  stoppingInstanceIds = [],
  retryingEnvelopeIds = [],
  recoveringSession = false,
  clearingSession = false,
}: CrewDebugPaneSurfaceProps): ReactElement {
  const { t } = useI18n()
  const state = buildCrewDebugPaneState(snapshot)
  const selectScope = (scope: CrewDebugScope): void => {
    if (!onSelectScope) return
    void onSelectScope(scope)
  }

  if (state.selectedRunDetail && renderRunDetail)
    return <>{renderRunDetail(state.selectedRunDetail)}</>

  return (
    <section data-crew-debug-scope={state.selectedScope.kind}>
      <div data-crew-debug-summary>
        {!!onSelectScope && (
          <button
            type="button"
            data-crew-debug-select-crew="true"
            disabled={state.selectedScope.kind === 'crew'}
            aria-label={t('debug.crewShowOverview')}
            onClick={() => selectScope({ kind: 'crew' })}
          >
            {t('debug.crewOverview')}
          </button>
        )}
        {!!onDownloadPackage && (
          <button
            type="button"
            data-crew-debug-download="true"
            aria-label={t('debug.crewDownloadPackage')}
            onClick={() => {
              void onDownloadPackage()
            }}
          >
            {t('debug.crewDownload')}
          </button>
        )}
        {!!onRecoverSession && (
          <button
            type="button"
            data-crew-debug-recover-session="true"
            disabled={recoveringSession}
            aria-label={t('debug.crewRecoverSession')}
            onClick={() => {
              void onRecoverSession()
            }}
          >
            {recoveringSession ? t('debug.crewRecovering') : t('debug.crewRecover')}
          </button>
        )}
        {!!onClearSession && (
          <button
            type="button"
            data-crew-debug-clear-session="true"
            disabled={clearingSession}
            aria-label={t('debug.crewClearSession')}
            onClick={() => {
              void onClearSession()
            }}
          >
            {clearingSession ? t('debug.crewClearing') : t('debug.crewClear')}
          </button>
        )}
        <span data-kind="instances">{state.summary.instanceCount}</span>
        <span data-kind="runs">{state.summary.runCount}</span>
        <span data-kind="envelopes">{state.summary.envelopeCount}</span>
        <span data-kind="wait-for">{state.summary.waitForEdgeCount}</span>
        <span data-kind="deadlines">{state.summary.deadlinePendingCount}</span>
        <span data-kind="reaper">{state.summary.reaperPendingCount}</span>
        <span data-kind="leases">{state.summary.leaseCount}</span>
      </div>
      {state.selectedScope.kind === 'crew' && (
        <div data-crew-debug-overview>
          <div data-kind="instances">
            {state.instances.map((instance) => (
              <div key={instance.instanceId} data-crew-debug-instance-row={instance.instanceId}>
                <span data-kind="label">{instance.label}</span>
                <span data-kind="status">{instance.status}</span>
                <span data-kind="space-kind">{instance.spaceKind}</span>
                <span data-kind="workspace-root">{instance.root ?? 'none'}</span>
                {!!onSelectScope && (
                  <button
                    type="button"
                    data-crew-debug-select-instance={instance.instanceId}
                    aria-label={t('debug.crewInspectInstance', { label: instance.label })}
                    onClick={() =>
                      selectScope({ kind: 'instance', instanceId: instance.instanceId })
                    }
                  >
                    {t('debug.crewInspect')}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div data-kind="runs">
            {state.runs.map((run) => (
              <div key={run.runId} data-crew-debug-run-row={run.runId}>
                <span data-kind="instance-id">{run.instanceId}</span>
                <span data-kind="run-status">{run.runStatus}</span>
                <span data-kind="run-kind">{run.runKind}</span>
                {!!onSelectScope && (
                  <button
                    type="button"
                    data-crew-debug-select-run={run.runId}
                    aria-label={t('debug.crewInspectRun', { id: run.runId })}
                    onClick={() => selectScope({ kind: 'run', runId: run.runId })}
                  >
                    {t('debug.crewInspect')}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div data-kind="envelopes">
            {state.envelopes.map((envelope) => (
              <div key={envelope.envelopeId} data-crew-debug-envelope-row={envelope.envelopeId}>
                <span data-kind="from-instance">{envelope.fromInstanceId}</span>
                <span data-kind="to-instance">{envelope.toInstanceId}</span>
                <span data-kind="envelope-status">{envelope.status}</span>
                {!!onSelectScope && (
                  <button
                    type="button"
                    data-crew-debug-select-envelope={envelope.envelopeId}
                    aria-label={t('debug.crewInspectEnvelope', { id: envelope.envelopeId })}
                    onClick={() =>
                      selectScope({ kind: 'envelope', envelopeId: envelope.envelopeId })
                    }
                  >
                    {t('debug.crewInspect')}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div data-kind="topology">
            {state.topologyEdges.map((edge) => (
              <div key={edge.envelopeId} data-crew-debug-topology-edge={edge.envelopeId}>
                <span data-kind="from-instance">{edge.fromInstanceId}</span>
                <span data-kind="to-instance">{edge.toInstanceId}</span>
                <span data-kind="correlation-id">{edge.correlationId}</span>
              </div>
            ))}
          </div>
          <div data-kind="leases">
            {state.leases.map((lease, index) => {
              const leaseId = lease.leaseId ?? `lease-${index}`
              return (
                <div key={leaseId} data-crew-debug-lease-row={leaseId}>
                  <span data-kind="lease-kind">{lease.kind ?? 'unknown'}</span>
                  <span data-kind="instance-id">{lease.instanceId ?? 'unknown'}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {state.selectedInstanceDetail && (
        <div data-crew-debug-instance-detail={state.selectedInstanceDetail.instanceId}>
          <span data-kind="instance-status">{state.selectedInstanceDetail.status}</span>
          <span data-kind="space-kind">{state.selectedInstanceDetail.spaceKind}</span>
          <span data-kind="workspace-root">
            {state.selectedInstanceDetail.workspaceRoot
              ? state.selectedInstanceDetail.workspaceRoot
              : 'none'}
          </span>
          <span data-kind="lane-source-session-id">
            {state.selectedInstanceDetail.laneSourceSessionId}
          </span>
          <span data-kind="run-count">{state.selectedInstanceDetail.runIds.length}</span>
          <span data-kind="mailbox-depth">{state.selectedInstanceDetail.mailboxDepth}</span>
          <span data-kind="inbound-envelope-count">
            {state.selectedInstanceDetail.inboundEnvelopeIds.length}
          </span>
          <span data-kind="outbound-envelope-count">
            {state.selectedInstanceDetail.outboundEnvelopeIds.length}
          </span>
          <span data-kind="delegated-from">
            {state.selectedInstanceDetail.delegatedFromInstanceIds.join(',')}
          </span>
          <span data-kind="delegated-to">
            {state.selectedInstanceDetail.delegatedToInstanceIds.join(',')}
          </span>
          <span data-kind="lease-count">{state.selectedInstanceDetail.leases.length}</span>
          <span data-kind="lease-ids">
            {state.selectedInstanceDetail.leases
              .map((lease) => lease.leaseId)
              .filter(isPresent)
              .join(',')}
          </span>
        </div>
      )}
      {!!state.selectedRunDetail && (
        <div data-crew-debug-run-detail={state.selectedRunDetail.runId}>
          <span data-kind="lane-source-session-id">
            {state.selectedRunDetail.laneSourceSessionId}
          </span>
          <span data-kind="transcript-ref">{state.selectedRunDetail.transcriptRef}</span>
          <span data-kind="debug-ref">{state.selectedRunDetail.debugRef}</span>
          <span data-kind="envelope-ids">{state.selectedRunDetail.envelopeIds.join(',')}</span>
          <span data-kind="worker-thread-ids">
            {state.selectedRunDetail.workerThreadIds.join(',')}
          </span>
        </div>
      )}
      {!!state.selectedEnvelopeDetail && (
        <div data-crew-debug-envelope-detail={state.selectedEnvelopeDetail.envelopeId}>
          <span data-kind="from-instance">{state.selectedEnvelopeDetail.fromInstanceId}</span>
          <span data-kind="to-instance">{state.selectedEnvelopeDetail.toInstanceId}</span>
          <span data-kind="correlation-id">{state.selectedEnvelopeDetail.correlationId}</span>
          <span data-kind="envelope-status">{state.selectedEnvelopeDetail.status}</span>
          <span data-kind="execution-task-status">
            {state.selectedEnvelopeDetail.executionTaskStatus}
          </span>
          <span data-kind="causation-chain">
            {state.selectedEnvelopeDetail.causationChain.join('>')}
          </span>
          <span data-kind="idempotency-key">
            {state.selectedEnvelopeDetail.idempotencyKey ?? 'none'}
          </span>
          <span data-kind="prompt-preview">
            {state.selectedEnvelopeDetail.payloadSummary.promptPreview}
          </span>
          <span data-kind="context-ref-count">
            {state.selectedEnvelopeDetail.payloadSummary.contextRefCount}
          </span>
          <span data-kind="readonly">
            {state.selectedEnvelopeDetail.payloadSummary.readonly ? 'true' : 'false'}
          </span>
          <span data-kind="deadline-ms">{state.selectedEnvelopeDetail.deadlineMs ?? 'none'}</span>
          <span data-kind="future-state">
            {state.selectedEnvelopeDetail.future?.state ?? 'none'}
          </span>
          <span data-kind="future-result-status">
            {state.selectedEnvelopeDetail.future?.resultStatus ?? 'none'}
          </span>
          <span data-kind="result-status">
            {state.selectedEnvelopeDetail.result?.status ?? 'pending'}
          </span>
          {!!state.selectedEnvelopeDetail.error && (
            <span data-kind="result-error">{state.selectedEnvelopeDetail.error.code}</span>
          )}
          {!!(
            onRetryEnvelope && isRetryableEnvelopeStatus(state.selectedEnvelopeDetail.status)
          ) && (
            <button
              type="button"
              data-crew-debug-retry-envelope={state.selectedEnvelopeDetail.envelopeId}
              disabled={retryingEnvelopeIds.includes(state.selectedEnvelopeDetail.envelopeId)}
              title={t('debug.crewRetryEnvelope', {
                id: state.selectedEnvelopeDetail.envelopeId,
              })}
              aria-label={t('debug.crewRetryEnvelope', {
                id: state.selectedEnvelopeDetail.envelopeId,
              })}
              onClick={() => {
                void onRetryEnvelope(state.selectedEnvelopeDetail!.envelopeId)
              }}
            >
              <ArrowClockwiseIcon size={14} weight="bold" aria-hidden />
              <span>
                {retryingEnvelopeIds.includes(state.selectedEnvelopeDetail.envelopeId)
                  ? t('debug.crewRetrying')
                  : t('debug.crewRetry')}
              </span>
            </button>
          )}
        </div>
      )}
      {!!(onStopInstance && !isEmpty(state.stoppableInstances)) && (
        <div data-crew-debug-stop-list>
          {state.stoppableInstances.map((instance) => {
            const stopping = stoppingInstanceIds.includes(instance.instanceId)
            return (
              <button
                key={instance.instanceId}
                type="button"
                data-crew-debug-stop-instance={instance.instanceId}
                disabled={stopping}
                title={t('debug.crewStopInstance', { label: instance.label })}
                aria-label={t('debug.crewStopInstance', { label: instance.label })}
                onClick={() => {
                  void onStopInstance(instance.instanceId)
                }}
              >
                <StopCircleIcon size={14} weight="bold" aria-hidden />
                <span>{stopping ? t('debug.crewStopping') : t('debug.crewStop')}</span>
                <span>{instance.label}</span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

export { CrewDebugPaneSurface }
export type { CrewDebugPaneSurfaceProps }
