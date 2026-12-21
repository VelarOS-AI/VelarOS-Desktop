/** 只在选中的运行上读取聊天追踪，复用回合增量游标和支线选择。 */
import { type ReactElement, useEffect, useMemo, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import type { ScheduledTaskRun } from '@velaros/ipc'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import {
  ChatConversationPane,
  type ConversationRenderSlots,
  ConversationActionPortProvider,
  ConversationRenderSlotsProvider,
  emptyConversationActionPort,
  useConversationRenderSlots,
  useScrollToBottom,
} from '@velaros-ai/ui/conversation'
import type { ScriptExecutionBlock } from '@velaros-ai/ui/conversation/contracts'

import { scheduledTaskSessionId } from '@shared/ScheduledTaskSchedule'

import { useDebugTurnDetail } from '@/hooks/debug/useDebugTurnDetail'
import { useDebugTurnTrace } from '@/hooks/debug/useDebugTurnTrace'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'
import { debugTraceBranchOptions } from '@/utils/debug/debugTurns'

import styles from '@/styles/pages/TasksPage.module.css'

import { taskRunConversation, taskScriptBlock } from './taskRunConversation.pure'

const RefreshMs = 3000
const RootBranch = '__root__'

export function TaskRunConversation({ run }: { run: ScheduledTaskRun }): ReactElement {
  const { t } = useI18n()
  const sessionId = scheduledTaskSessionId(run.id)
  const [branch, setBranch] = useState<Nullable<string>>(null)
  const [tick, setTick] = useState(0)
  const timers = useTimerScope('TaskRunConversation')
  const running = run.status === 'running'
  const { page, branches, loading, error, reload } = useDebugTurnTrace({
    open: true,
    sessionId,
    branch,
    contextId: null,
    revision: `${run.status}:${tick}`,
  })
  // 静默会话没有聊天流。只在运行中、上次读取完毕且面板可见时刷新。
  useEffect(() => {
    if (!running || loading) return
    const timer = timers.every(RefreshMs, () => {
      if (!document.hidden) setTick((value) => value + 1)
    })
    return () => {
      timer.cancel()
    }
  }, [running, loading, timers])
  const options = debugTraceBranchOptions(branches, branch, t)
  const slots = useConversationRenderSlots()
  const readOnlySlots = useMemo<ConversationRenderSlots>(
    () => ({
      ...slots,
      assistantFooterActions: undefined,
      // 静默会话没有聊天列表的子线程存档，点击卡片直接进入同次执行的支线。
      workerThreadPanel: (props) =>
        slots.workerThreadPanel({ ...props, variant: 'default', onOpenThread: setBranch }),
      scriptExecutionDetails: ({ block, render }: DetailRenderer) => {
        if (
          running ||
          !page?.contextId ||
          !(
            block.sourceTruncated ||
            block.calls.some((call) => call.inputTruncated || call.outputTruncated)
          )
        )
          return null
        const turn = page.turns.find((turn) =>
          turn.executions.some((item) => item.executionId === block.id)
        )
        return turn ? (
          <FullScript
            key={turn.sequence}
            sessionId={sessionId}
            branch={branch}
            contextId={page.contextId}
            sequence={turn.sequence}
            block={block}
            render={render}
          />
        ) : null
      },
    }),
    [slots, running, page, branch, sessionId]
  )
  const active = branches.some((item) => item.sessionId === branch && item.status === 'active')
  const conversation = useMemo(
    () =>
      taskRunConversation(run, page?.turns ?? [], branch, active, t('tasksPage.runStatus.running')),
    [run, page, branch, active, t]
  )
  const { scrollRef, followLocked, setFollowLocked } = useScrollToBottom<HTMLDivElement>(
    conversation.messages,
    conversation.sessionId
  )
  return (
    <>
      {options.length > 0 && (
        <div className={styles.branches}>
          <Select
            size="xs"
            value={branch ?? RootBranch}
            options={[{ value: RootBranch, label: t('debug.turns.branchRoot') }, ...options]}
            onChange={(value) => setBranch(value === RootBranch ? null : value)}
          />
        </div>
      )}
      {error && (
        <div role="alert" className={styles.error}>
          {error}
          <IconButton
            size="icon-sm"
            label={t('common.refresh')}
            disabled={loading}
            onClick={reload}
          >
            <ArrowClockwiseIcon size={15} />
          </IconButton>
        </div>
      )}
      {!conversation.messages.length &&
        !conversation.isStreaming &&
        !error &&
        conversation.runtime.status !== 'failed' && (
          <p className={styles.noRuns}>{t(loading ? 'common.loading' : 'debug.turns.empty')}</p>
        )}
      <ConversationRenderSlotsProvider slots={readOnlySlots}>
        <ConversationActionPortProvider value={emptyConversationActionPort}>
          <ChatConversationPane
            key={conversation.sessionId}
            conversation={conversation}
            variant="side"
            composer={null}
            scrollRef={scrollRef}
            followLocked={followLocked}
            onFollowLockedChange={setFollowLocked}
            onOpenWorkerThread={setBranch}
          />
        </ConversationActionPortProvider>
      </ConversationRenderSlotsProvider>
    </>
  )
}

interface DetailRenderer {
  block: ScriptExecutionBlock
  render(block: ScriptExecutionBlock): ReactElement
}
interface FullScriptProps extends DetailRenderer {
  sessionId: string
  contextId: string
  branch: Nullable<string>
  sequence: number
}

function FullScript({
  sessionId,
  contextId,
  branch,
  sequence,
  block,
  render,
}: FullScriptProps): ReactElement {
  const { t } = useI18n()
  const { turn, error } = useDebugTurnDetail(sessionId, contextId, branch, sequence)
  const execution = turn?.executions.find((entry) => entry.executionId === block.id)
  if (turn && execution) return render(taskScriptBlock(turn.turnId, execution, false))
  if (!turn && !error) return <p>{t('common.loading')}</p>
  return (
    <>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {render(block)}
    </>
  )
}
