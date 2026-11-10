// 团队工作通过既有 Runtime 执行；这里只衔接规范会话、持久输入和同目录任务顺序。
import { resolve } from 'node:path'

import type {
  ChatSendRequest,
  ChatSessionStateSaveSnapshot,
  Team,
  TeamCatalog,
  TeamDispatchOutcome,
  TeamSessionDescriptor,
} from '@velaros/ipc'
import type { ChatStreamEventEnvelope } from '@velaros/ipc/protocol'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import {
  ConversationInputNotice,
  type ConversationInputProjection,
} from '@shared/conversation/ConversationInput'
import { userFacingError } from '@shared/UserFacingError'

import type { TeamExecutionContext } from '../../domain/types/TeamExecutionTypes'
import type { ConversationRuntimeApi } from '../runtime/ConversationRuntime'
import type { SessionAccessApi } from '../runtime/SessionAccess'
import type { StreamRecoveryStoreApi } from '../state/StreamRecoveryStore'

import type { BrowserServiceApi } from './BrowserService'
import type { PeopleServiceApi } from './PeopleService'
import { createTeamOrganizationModule } from './TeamOrganizationModule'
import type { TeamExecutionRequest, TeamServiceApi } from './TeamService'
import type { WorkspaceRootServiceApi } from './WorkspaceRootService'

interface TeamExecutionServiceOptions {
  teams: TeamServiceApi
  people: Pick<PeopleServiceApi, 'catalog' | 'create'>
  runtime: Pick<ConversationRuntimeApi, 'resolve' | 'subscribeRunOutcome'>
  roots: Pick<WorkspaceRootServiceApi, 'addRoot'>
  browser: Pick<BrowserServiceApi, 'enterSite'>
  recovery: Pick<StreamRecoveryStoreApi, 'start' | 'recordEvent'>
  publish(envelope: ChatStreamEventEnvelope): void
  changed(): void
  account(): Nullable<string>
  access: Pick<SessionAccessApi, 'revision'>
}

export class TeamExecutionService {
  private readonly queue = createKeyedSerialQueue()
  /** 派生索引只用于同步快照入口；TeamStore 仍是组织事实的唯一来源。 */
  private readonly sessions = new Map<string, TeamSessionDescriptor>()
  private indexedAccount: Nullable<string> = null
  private initialization?: { key: string; promise: Promise<void> }
  private closed = false

  public constructor(private readonly options: TeamExecutionServiceOptions) {}

  public async initialize(): Promise<void> {
    const key = `${this.options.account()}:${this.options.access.revision}`
    if (this.initialization?.key === key) return this.initialization.promise
    const promise = this.options.teams.recoverInterrupted()
    const initialization = { key, promise }
    this.initialization = initialization
    try {
      await promise
    } catch (error) {
      if (this.initialization === initialization) this.initialization = undefined
      throw error
    }
  }

  public async catalog(): Promise<TeamCatalog> {
    await this.initialize()
    const catalog = await this.options.teams.catalog()
    this.ensureAccountIndex()
    this.sessions.clear()
    for (const team of catalog.teams)
      for (const session of team.sessions) this.sessions.set(session.id, session)
    return catalog
  }

  public changed(team: Team): void {
    this.ensureAccountIndex()
    for (const session of team.sessions) this.sessions.set(session.id, session)
    this.options.changed()
  }

  public async context(request: ChatSendRequest): Promise<TeamExecutionContext | undefined> {
    this.ensureAccountIndex()
    const session = this.sessions.get(request.sessionId)
    if (!session) return undefined
    const team = await this.options.teams.get({ teamId: session.teamId })
    if (
      request.personId !== session.personId ||
      request.space !== session.binding.space ||
      (request.workspaceRoot ?? null) !== session.binding.workspaceRoot
    )
      throw userFacingError('CONFLICT', 'Team session identity and resources are fixed.', {
        key: 'errors.team.conflict',
      })
    if (session.purpose === 'task') {
      const task = team.tasks.find((candidate) => candidate.id === session.taskId)!
      const dispatch = task.dispatches.find((candidate) => candidate.sessionId === session.id)
      if (!dispatch || dispatch.inputMessageId !== request.message.messageId || dispatch.settled)
        throw userFacingError('VALIDATION', 'Task execution must use its registered dispatch.', {
          key: 'errors.team.taskDispatchRequired',
        })
    }
    const roleInstructions =
      session.purpose === 'leader'
        ? '你是本团队的 Team Leader，负责与用户对接需求、查询人才、创建成员、拆解并派发任务、跟踪真实结果和验收交付。通过 velaros:team 查询团队与人才，先明确目标和验收标准，再安排合适人员。人员独立执行；派发受理不等于工作完成。派发后可以继续组织其他任务，随后用 waitForTask 等待指定 inputMessageId 的真实收场，核验实际结果与产物，再验收或安排修订。持续组织本次需求直至交付或出现需要用户决定的问题，不能将任务已派发作为完成交付。团队可持续承接用户后续需求。'
        : `你是本次团队任务的负责人。完成任务后通过 velaros:team 的 get() 读取最新版本，使用本次派发 inputMessageId 提交 submitTaskResult({expectedRevision,taskId,inputMessageId,summary,artifacts})，再正常结束运行；提交产物不等于验收通过。当前 taskId=${session.taskId}。`
    return {
      instructions: [roleInstructions, `团队：${team.name}`, `团队规范：\n${team.rules}`].join(
        '\n'
      ),
      workerInstructions: [`团队：${team.name}`, `团队规范：\n${team.rules}`].join('\n'),
      module: createTeamOrganizationModule({
        session,
        port: this.options.teams.forSession(session.id),
        people: this.options.people,
      }),
    }
  }

  /** 同步保存仅核验归属字段，不从聊天快照反向改写组织关系。 */
  public assertSnapshot(sessionId: string, snapshot: ChatSessionStateSaveSnapshot): void {
    this.ensureAccountIndex()
    const session = this.sessions.get(sessionId)
    if (!session && snapshot.session.folderId !== null) return
    if (
      !session ||
      snapshot.session.folderId !== null ||
      snapshot.session.personId !== session.personId ||
      snapshot.session.space !== session.binding.space ||
      (snapshot.session.rootPath ?? null) !== session.binding.workspaceRoot
    )
      throw userFacingError('CONFLICT', 'Session snapshot does not match the Team descriptor.', {
        key: 'errors.team.conflict',
      })
  }

  public dispatch(
    request: TeamExecutionRequest,
    signal: AbortSignal
  ): Promise<{
    completed: Promise<TeamDispatchOutcome>
  }> {
    const accepted = Promise.withResolvers<{ completed: Promise<TeamDispatchOutcome> }>()
    const abort = (): void => accepted.reject(AppError.from(signal.reason))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    const root = request.session.binding.workspaceRoot
    const key = root ? resolve(root) : request.session.id
    const directoryKey = process.platform === 'win32' ? key.toLowerCase() : key
    void this.queue
      .run(directoryKey, async () => {
        request.assertCurrent()
        signal.throwIfAborted()
        if (this.closed)
          throw userFacingError('UNAVAILABLE', 'Team execution is closed.', {
            key: 'errors.conversation.closing',
          })
        const submission = await this.submit(request, signal)
        signal.removeEventListener('abort', abort)
        accepted.resolve(submission)
        // 只有 Team 调度使用此顺序；普通工作台与全局资源访问不增加占用锁。
        await submission.completed
      })
      .catch((error: unknown) => {
        accepted.reject(error)
        Log.tag('TeamExecution').caught('Team dispatch did not finish normally', error)
      })
      .finally(() => signal.removeEventListener('abort', abort))
    return accepted.promise
  }

  public close(): void {
    this.closed = true
  }

  private async submit(
    request: TeamExecutionRequest,
    signal: AbortSignal
  ): Promise<{
    completed: Promise<TeamDispatchOutcome>
  }> {
    const { session, task, team, inputMessageId } = request
    if (session.binding.workspaceRoot)
      this.options.roots.addRoot(session.id, session.binding.workspaceRoot)
    if (session.binding.browserSiteUrl)
      this.options.browser.enterSite(session.id, session.binding.browserSiteUrl)
    const timestamp = Date.now()
    const text = [
      `任务：${task.title}`,
      task.description,
      `验收标准：\n${task.acceptanceCriteria}`,
      `本次派发 inputMessageId=${inputMessageId}`,
      `任务材料引用：${JSON.stringify(task.inputRefs)}`,
    ].join('\n\n')
    const input: ConversationInputProjection = {
      id: inputMessageId,
      text,
      timestamp,
      origin: {
        teamId: team.id,
        personId: team.leaderPersonId,
        sessionId: team.leaderSessionId,
        title: team.name,
      },
    }
    request.assertCurrent()
    await this.options.recovery.start(session.id)
    this.options.publish(
      await this.options.recovery.recordEvent(session.id, {
        type: 'notice',
        kind: ConversationInputNotice,
        payload: input,
      })
    )
    const outcome = Promise.withResolvers<TeamDispatchOutcome>()
    const off = this.options.runtime.subscribeRunOutcome((result) => {
      if (result.sessionId === session.id && result.messageId === inputMessageId)
        outcome.resolve({ status: result.status, reason: result.reason })
    })
    try {
      request.assertCurrent()
      const submission = this.options.runtime.resolve(session.id).submit(
        {
          sessionId: session.id,
          personId: session.personId,
          space: session.binding.space,
          workspaceRoot: session.binding.workspaceRoot,
          message: {
            messageId: inputMessageId,
            runId: inputMessageId,
            turnId: inputMessageId,
            role: 'user',
            timestamp,
            textBlocks: [text],
            toolCalls: [],
          },
        },
        { assertCurrent: request.assertCurrent },
        signal
      )
      const completed = submission.completed.then(() => outcome.promise).finally(off)
      // completed 的拒绝立即由队列观察，准入失败也不会留下未处理的拒绝。
      void completed.catch((error: unknown) =>
        Log.tag('TeamExecution').caught('Team execution failed', error)
      )
      await submission.accepted
      return { completed }
    } catch (error) {
      off()
      throw error
    }
  }

  private ensureAccountIndex(): void {
    const account = this.options.account()
    if (account === this.indexedAccount) return
    this.sessions.clear()
    this.indexedAccount = account
  }
}
