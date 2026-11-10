/** 长期团队的组织命令与任务回执；实际执行经注入端口复用已有 Runtime。 */
import { randomUUID } from 'node:crypto'

import type {
  Team,
  TeamArchiveRequest,
  TeamCatalog,
  TeamCreateRequest,
  TeamDispatchOutcome,
  TeamDispatchReceipt,
  TeamMemberAddRequest,
  TeamMemberRemoveRequest,
  TeamMutationRequest,
  TeamRequest,
  TeamRulesUpdateRequest,
  TeamSessionDescriptor,
  TeamTask,
  TeamTaskAssignRequest,
  TeamTaskCancelRequest,
  TeamTaskCreateRequest,
  TeamTaskDispatchRequest,
  TeamTaskResultRequest,
  TeamTaskReviewRequest,
} from '@velaros/ipc'
import type { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { userFacingError } from '@shared/UserFacingError'

import {
  TeamArchiveRequestSchema,
  TeamCreateRequestSchema,
  TeamMemberAddRequestSchema,
  TeamMemberRemoveRequestSchema,
  TeamRequestSchema,
  TeamRulesUpdateRequestSchema,
  TeamTaskAssignRequestSchema,
  TeamTaskCancelRequestSchema,
  TeamTaskCreateRequestSchema,
  TeamTaskDispatchRequestSchema,
  TeamTaskResultRequestSchema,
  TeamTaskReviewRequestSchema,
  TeamTaskWaitInputSchema,
} from '../../domain/rules/TeamRules'
import type { TeamStore } from '../../infrastructure/storage/TeamStore'
import type { SessionAccessApi } from '../runtime/SessionAccess'

import type { PeopleServiceApi } from './PeopleService'

interface TeamAuthorization {
  account: string
  assertCurrent(): void
}

export interface TeamExecutionRequest {
  team: Team
  task: TeamTask
  session: TeamSessionDescriptor
  inputMessageId: string
  assertCurrent(): void
}

interface TeamServiceOptions {
  store: Pick<TeamStore, 'list' | 'create' | 'update'>
  people: Pick<PeopleServiceApi, 'get'>
  account(): Nullable<string>
  access: Pick<SessionAccessApi, 'createLease'>
  /** 外层只在实际准入后返回；completed 给出目标会话真实收场回执。 */
  dispatch(
    request: TeamExecutionRequest,
    signal: AbortSignal
  ): Promise<{
    completed: Promise<TeamDispatchOutcome>
  }>
  cancel(sessionId: string): Promise<void>
  onChanged?(team: Team): void
}

/** 模型端口没有 teamId；团队范围只能从注入时的规范来源会话取得。 */
export interface TeamSessionPort {
  get(): Promise<Team>
  updateRules(request: Omit<TeamRulesUpdateRequest, 'teamId'>): Promise<Team>
  archive(request: Omit<TeamArchiveRequest, 'teamId'>): Promise<Team>
  addMember(request: Omit<TeamMemberAddRequest, 'teamId'>): Promise<Team>
  removeMember(request: Omit<TeamMemberRemoveRequest, 'teamId'>): Promise<Team>
  createTask(request: Omit<TeamTaskCreateRequest, 'teamId'>): Promise<Team>
  assignTask(request: Omit<TeamTaskAssignRequest, 'teamId'>): Promise<Team>
  dispatchTask(
    request: Omit<TeamTaskDispatchRequest, 'teamId'>,
    signal?: AbortSignal
  ): Promise<TeamDispatchReceipt>
  waitForTask(input: { taskId: string; inputMessageId: string }, signal: AbortSignal): Promise<Team>
  submitTaskResult(request: Omit<TeamTaskResultRequest, 'teamId'>): Promise<Team>
  reviewTask(request: Omit<TeamTaskReviewRequest, 'teamId'>): Promise<Team>
  cancelTask(request: Omit<TeamTaskCancelRequest, 'teamId'>): Promise<Team>
}

export interface TeamServiceApi {
  catalog(): Promise<TeamCatalog>
  get(request: TeamRequest): Promise<Team>
  create(request: TeamCreateRequest): Promise<Team>
  updateRules(request: TeamRulesUpdateRequest): Promise<Team>
  archive(request: TeamArchiveRequest): Promise<Team>
  addMember(request: TeamMemberAddRequest): Promise<Team>
  removeMember(request: TeamMemberRemoveRequest): Promise<Team>
  createTask(request: TeamTaskCreateRequest): Promise<Team>
  assignTask(request: TeamTaskAssignRequest): Promise<Team>
  dispatchTask(request: TeamTaskDispatchRequest, signal?: AbortSignal): Promise<TeamDispatchReceipt>
  submitTaskResult(request: TeamTaskResultRequest): Promise<Team>
  reviewTask(request: TeamTaskReviewRequest): Promise<Team>
  cancelTask(request: TeamTaskCancelRequest): Promise<Team>
  forSession(sessionId: string): TeamSessionPort
  recoverInterrupted(): Promise<void>
  waitForSettlements(): Promise<void>
}

const log = Log.tag('TeamService')

export class TeamService implements TeamServiceApi {
  private readonly admissions = new Map<string, AbortController>()
  private readonly dispatchCalls = new Map<string, Promise<void>>()
  private readonly settlements = new Map<string, Promise<void>>()
  private settlementFailure?: AppError

  public constructor(private readonly options: TeamServiceOptions) {}

  public async catalog(): Promise<TeamCatalog> {
    const authorization = this.authorize()
    const teams = await this.options.store.list(authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    return { teams }
  }

  public async get(request: TeamRequest): Promise<Team> {
    const parsed = parse(TeamRequestSchema, request)
    const { teams } = await this.catalog()
    const team = teams.find((candidate) => candidate.id === parsed.teamId)
    if (!team)
      throw userFacingError('NOT_FOUND', 'Team does not exist in the current account.', {
        key: 'errors.team.notFound',
      })
    return team
  }

  public async create(request: TeamCreateRequest): Promise<Team> {
    const parsed = parse(TeamCreateRequestSchema, request)
    const authorization = this.authorize()
    await this.options.people.get(parsed.leaderPersonId)
    authorization.assertCurrent()
    const now = Date.now()
    const teamId = randomUUID()
    const leaderSessionId = randomUUID()
    const team = await this.options.store.create(
      authorization.account,
      {
        id: teamId,
        name: parsed.name,
        rules: '',
        binding: parsed.binding,
        leaderPersonId: parsed.leaderPersonId,
        leaderSessionId,
        members: [{ personId: parsed.leaderPersonId, responsibility: '' }],
        tasks: [],
        sessions: [
          {
            id: leaderSessionId,
            teamId,
            personId: parsed.leaderPersonId,
            taskId: null,
            // Leader 不持有目标项目目录租约，避免等待人员准入时互相等待同一个目录。
            purpose: 'leader',
            binding: {
              space: WorkspaceSpaceKind.System,
              workspaceRoot: null,
              browserSiteUrl: null,
            },
            createdAt: now,
          },
        ],
        archivedAt: null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      },
      authorization.assertCurrent
    )
    this.changed(team)
    return team
  }

  public updateRules(request: TeamRulesUpdateRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamRulesUpdateRequestSchema, request)
    return this.change(parsed, sourceSessionId, (team) => {
      team.rules = parsed.rules
    })
  }

  public archive(request: TeamArchiveRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamArchiveRequestSchema, request)
    return this.change(
      parsed,
      sourceSessionId,
      (team) => {
        team.archivedAt = parsed.archived ? Date.now() : null
      },
      true
    )
  }

  public async addMember(request: TeamMemberAddRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamMemberAddRequestSchema, request)
    const authorization = this.authorize()
    await this.options.people.get(parsed.personId)
    authorization.assertCurrent()
    return this.change(parsed, sourceSessionId, (team) => {
      authorization.assertCurrent()
      if (team.members.some((member) => member.personId === parsed.personId))
        throw userFacingError('CONFLICT', 'Person is already a member of this Team.', {
          key: 'errors.team.conflict',
        })
      team.members.push({ personId: parsed.personId, responsibility: parsed.responsibility })
    })
  }

  public removeMember(request: TeamMemberRemoveRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamMemberRemoveRequestSchema, request)
    return this.change(parsed, sourceSessionId, (team) => {
      assertMember(team, parsed.personId)
      if (
        team.leaderPersonId === parsed.personId ||
        team.tasks.some(
          (task) =>
            task.assigneePersonId === parsed.personId &&
            (task.phase === 'open' ||
              task.phase === 'review' ||
              task.dispatches.some((item) => !item.settled))
        )
      )
        throw userFacingError(
          'CONFLICT',
          'Leader or member with unfinished work cannot be removed.',
          {
            key: 'errors.team.memberUnavailable',
          }
        )
      team.members = team.members.filter((member) => member.personId !== parsed.personId)
    })
  }

  public createTask(request: TeamTaskCreateRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamTaskCreateRequestSchema, request)
    return this.change(parsed, sourceSessionId, (team) => {
      if (parsed.assigneePersonId) assertMember(team, parsed.assigneePersonId)
      for (const id of parsed.dependsOnTaskIds) findTask(team, id)
      const now = Date.now()
      team.tasks.push({
        id: randomUUID(),
        title: parsed.title,
        description: parsed.description,
        acceptanceCriteria: parsed.acceptanceCriteria,
        assigneePersonId: parsed.assigneePersonId,
        dependsOnTaskIds: parsed.dependsOnTaskIds,
        inputRefs: parsed.inputRefs,
        phase: 'open',
        dispatches: [],
        result: null,
        review: null,
        createdAt: now,
        updatedAt: now,
      })
    })
  }

  public assignTask(request: TeamTaskAssignRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamTaskAssignRequestSchema, request)
    return this.change(parsed, sourceSessionId, (team) => {
      assertMember(team, parsed.personId)
      const task = findTask(team, parsed.taskId)
      assertTaskOpen(task)
      assertNoActiveDispatch([task])
      task.assigneePersonId = parsed.personId
      task.result = null
      task.review = null
      task.updatedAt = Date.now()
    })
  }

  public async dispatchTask(
    request: TeamTaskDispatchRequest,
    signal?: AbortSignal,
    sourceSessionId?: string
  ): Promise<TeamDispatchReceipt> {
    const parsed = parse(TeamTaskDispatchRequestSchema, request)
    const authorization = this.authorize()
    signal?.throwIfAborted()
    const inputMessageId = randomUUID()
    const sessionId = randomUUID()
    const call = Promise.withResolvers<void>()
    this.dispatchCalls.set(inputMessageId, call.promise)
    const controller = new AbortController()
    const abort = (): void => controller.abort(signal!.reason)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    this.admissions.set(inputMessageId, controller)
    let prepared: Team
    try {
      prepared = await this.change(parsed, sourceSessionId, (team) => {
        authorization.assertCurrent()
        controller.signal.throwIfAborted()
        const task = findTask(team, parsed.taskId)
        assertTaskOpen(task)
        assertNoActiveDispatch([task])
        if (!task.assigneePersonId)
          throw userFacingError('VALIDATION', 'Task must be assigned before dispatch.', {
            key: 'errors.team.memberUnavailable',
          })
        assertMember(team, task.assigneePersonId)
        if (task.dependsOnTaskIds.some((id) => findTask(team, id).phase !== 'accepted'))
          throw userFacingError('CONFLICT', 'Task dependencies have not been accepted.', {
            key: 'errors.team.dependencyBlocked',
          })
        const now = Date.now()
        team.sessions.push({
          id: sessionId,
          teamId: team.id,
          personId: task.assigneePersonId,
          taskId: task.id,
          purpose: 'task',
          binding: structuredClone(team.binding),
          createdAt: now,
        })
        task.dispatches.push({ inputMessageId, sessionId, createdAt: now, settled: null })
        task.result = null
        task.review = null
        task.updatedAt = now
      })
    } catch (error) {
      signal?.removeEventListener('abort', abort)
      this.admissions.delete(inputMessageId)
      call.resolve()
      this.dispatchCalls.delete(inputMessageId)
      throw error
    }
    const task = findTask(prepared, parsed.taskId)
    const session = prepared.sessions.find((candidate) => candidate.id === sessionId)!
    let accepted = false
    try {
      const submission = await this.options.dispatch(
        {
          team: prepared,
          task,
          session,
          inputMessageId,
          assertCurrent: (): void => {
            authorization.assertCurrent()
            controller.signal.throwIfAborted()
          },
        },
        controller.signal
      )
      accepted = true
      // 准入后目标执行独立于 Leader 来源；来源结束不能撤回已被接纳的工作。
      signal?.removeEventListener('abort', abort)
      this.observe(submission.completed, authorization, prepared.id, task.id, inputMessageId)
      authorization.assertCurrent()
      return { team: await this.get({ teamId: prepared.id }), session, inputMessageId }
    } catch (error) {
      if (!accepted) {
        try {
          await this.settle(authorization, prepared.id, task.id, inputMessageId, {
            status: controller.signal.aborted ? 'cancelled' : 'failed',
            reason: AppError.getMessage(error),
          })
        } catch (settlementError) {
          this.settlementFailure ??= AppError.from(settlementError)
          throw settlementError
        }
      }
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
      if (!accepted) this.admissions.delete(inputMessageId)
      call.resolve()
      this.dispatchCalls.delete(inputMessageId)
    }
  }

  public submitTaskResult(request: TeamTaskResultRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamTaskResultRequestSchema, request)
    return this.change(
      parsed,
      sourceSessionId,
      (team) => {
        const task = findTask(team, parsed.taskId)
        assertTaskOpen(task)
        const latest = task.dispatches.at(-1)
        const session =
          latest && team.sessions.find((candidate) => candidate.id === latest.sessionId)
        if (
          !latest ||
          latest.inputMessageId !== parsed.inputMessageId ||
          !session ||
          (sourceSessionId &&
            sourceSessionId !== team.leaderSessionId &&
            sourceSessionId !== session.id)
        )
          throw userFacingError(
            'FORBIDDEN',
            'Result must identify the latest assigned task dispatch.',
            {
              key: 'errors.team.forbidden',
            }
          )
        task.result = {
          inputMessageId: latest.inputMessageId,
          summary: parsed.summary,
          artifacts: parsed.artifacts,
          personId: session.personId,
          submittedAt: Date.now(),
        }
        task.phase = latest.settled?.status === 'completed' ? 'review' : 'open'
        task.updatedAt = Date.now()
      },
      true,
      parsed.taskId
    )
  }

  public reviewTask(request: TeamTaskReviewRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamTaskReviewRequestSchema, request)
    return this.change(parsed, sourceSessionId, (team) => {
      const task = findTask(team, parsed.taskId)
      if (
        task.phase !== 'review' ||
        !task.result ||
        task.dispatches.at(-1)?.settled?.status !== 'completed'
      )
        throw userFacingError(
          'CONFLICT',
          'Review requires a submitted result and completed execution.',
          {
            key: 'errors.team.resultRequired',
          }
        )
      task.phase = parsed.decision === 'accept' ? 'accepted' : 'open'
      task.review = { decision: parsed.decision, reason: parsed.reason, reviewedAt: Date.now() }
      task.updatedAt = Date.now()
    })
  }

  public async cancelTask(request: TeamTaskCancelRequest, sourceSessionId?: string): Promise<Team> {
    const parsed = parse(TeamTaskCancelRequestSchema, request)
    const authorization = this.authorize()
    const team = await this.change(parsed, sourceSessionId, (current) => {
      const task = findTask(current, parsed.taskId)
      if (task.phase === 'accepted')
        throw userFacingError('CONFLICT', 'An accepted task cannot be cancelled.', {
          key: 'errors.team.taskUnavailable',
        })
      task.phase = 'cancelled'
      task.updatedAt = Date.now()
    })
    for (const dispatch of findTask(team, parsed.taskId).dispatches) {
      if (dispatch.settled) continue
      authorization.assertCurrent()
      this.admissions
        .get(dispatch.inputMessageId)
        ?.abort(new AppError('CANCELLED', 'Task admission cancelled by an explicit Team command.'))
      await this.options.cancel(dispatch.sessionId)
    }
    authorization.assertCurrent()
    return this.get({ teamId: team.id })
  }

  public forSession(sessionId: string): TeamSessionPort {
    const scope = (): Promise<Team> => this.teamOfSession(sessionId)
    return {
      get: scope,
      updateRules: async (request) =>
        this.updateRules(
          {
            ...request,
            teamId: (await scope()).id,
          },
          sessionId
        ),
      archive: async (request) =>
        this.archive({ ...request, teamId: (await scope()).id }, sessionId),
      addMember: async (request) =>
        this.addMember({ ...request, teamId: (await scope()).id }, sessionId),
      removeMember: async (request) =>
        this.removeMember(
          {
            ...request,
            teamId: (await scope()).id,
          },
          sessionId
        ),
      createTask: async (request) =>
        this.createTask(
          {
            ...request,
            teamId: (await scope()).id,
          },
          sessionId
        ),
      assignTask: async (request) =>
        this.assignTask(
          {
            ...request,
            teamId: (await scope()).id,
          },
          sessionId
        ),
      dispatchTask: async (request, signal) =>
        this.dispatchTask(
          {
            ...request,
            teamId: (await scope()).id,
          },
          signal,
          sessionId
        ),
      waitForTask: (input, signal) => this.waitForTask(sessionId, input, signal),
      submitTaskResult: async (request) =>
        this.submitTaskResult(
          {
            ...request,
            teamId: (await scope()).id,
          },
          sessionId
        ),
      reviewTask: async (request) =>
        this.reviewTask(
          {
            ...request,
            teamId: (await scope()).id,
          },
          sessionId
        ),
      cancelTask: async (request) =>
        this.cancelTask(
          {
            ...request,
            teamId: (await scope()).id,
          },
          sessionId
        ),
    }
  }

  /** 启动时显式结算上一进程的未确认投递，不自动重新执行不确定的输入。 */
  public async recoverInterrupted(): Promise<void> {
    const authorization = this.authorize()
    const teams = await this.options.store.list(authorization.account, authorization.assertCurrent)
    for (const team of teams) {
      const interrupted = team.tasks.flatMap((task) =>
        task.dispatches
          .filter((dispatch) => !dispatch.settled && !this.admissions.has(dispatch.inputMessageId))
          .map((dispatch) => ({ taskId: task.id, inputMessageId: dispatch.inputMessageId }))
      )
      if (!interrupted.length) continue
      const updated = await this.options.store.update(
        authorization.account,
        team.id,
        null,
        (current) => {
          for (const reference of interrupted) {
            const task = findTask(current, reference.taskId)
            const dispatch = task.dispatches.find(
              (item) => item.inputMessageId === reference.inputMessageId
            )!
            if (!dispatch.settled)
              dispatch.settled = { status: 'interrupted', reason: null, settledAt: Date.now() }
          }
        },
        authorization.assertCurrent
      )
      this.changed(updated)
    }
  }

  public async waitForSettlements(): Promise<void> {
    while (this.settlements.size || this.dispatchCalls.size)
      await Promise.allSettled([...this.dispatchCalls.values(), ...this.settlements.values()])
    if (this.settlementFailure) throw this.settlementFailure
  }

  private async waitForTask(
    sourceSessionId: string,
    input: { taskId: string; inputMessageId: string },
    signal: AbortSignal
  ): Promise<Team> {
    const parsed = parse(TeamTaskWaitInputSchema, input)
    const authorization = this.authorize()
    signal.throwIfAborted()
    const team = await this.teamOfSession(sourceSessionId)
    authorization.assertCurrent()
    this.assertActor(team, sourceSessionId)
    const dispatch = findTask(team, parsed.taskId).dispatches.find(
      (candidate) => candidate.inputMessageId === parsed.inputMessageId
    )
    if (!dispatch)
      throw userFacingError('NOT_FOUND', 'The specified Task dispatch does not exist.', {
        key: 'errors.team.taskUnavailable',
      })
    if (dispatch.settled) {
      signal.throwIfAborted()
      return team
    }
    const admission = this.dispatchCalls.get(parsed.inputMessageId)
    if (admission) await waitForSettlement(admission, signal)
    const settlement = this.settlements.get(parsed.inputMessageId)
    if (settlement) await waitForSettlement(settlement, signal)
    const current = await this.get({ teamId: team.id })
    authorization.assertCurrent()
    signal.throwIfAborted()
    this.assertActor(current, sourceSessionId)
    const settled = findTask(current, parsed.taskId).dispatches.find(
      (candidate) => candidate.inputMessageId === parsed.inputMessageId
    )!.settled
    if (!settled)
      throw (
        this.settlementFailure ??
        userFacingError('UNAVAILABLE', 'Task dispatch has no confirmed settlement receipt.', {
          key: 'errors.team.taskUnavailable',
        })
      )
    return current
  }

  private async change(
    request: TeamMutationRequest,
    sourceSessionId: LooseOptional<string>,
    apply: (team: Team) => void,
    allowArchived = false,
    ownTaskId?: string
  ): Promise<Team> {
    const authorization = this.authorize()
    const team = await this.options.store.update(
      authorization.account,
      request.teamId,
      request.expectedRevision,
      (current) => {
        this.assertActor(current, sourceSessionId, ownTaskId)
        if (current.archivedAt !== null && !allowArchived)
          throw userFacingError(
            'CONFLICT',
            'Archived Teams must be restored before modification.',
            {
              key: 'errors.team.taskUnavailable',
            }
          )
        apply(current)
      },
      authorization.assertCurrent
    )
    this.changed(team)
    return team
  }

  private assertActor(
    team: Team,
    sourceSessionId: LooseOptional<string>,
    ownTaskId?: string
  ): void {
    if (!sourceSessionId) return
    const session = team.sessions.find((candidate) => candidate.id === sourceSessionId)
    const member =
      session && team.members.some((candidate) => candidate.personId === session.personId)
    if (
      session &&
      member &&
      (session.id === team.leaderSessionId ||
        (ownTaskId &&
          session.purpose === 'task' &&
          session.taskId === ownTaskId &&
          findTask(team, ownTaskId).assigneePersonId === session.personId))
    )
      return
    throw userFacingError(
      'FORBIDDEN',
      'Canonical source session has no authority for this Team command.',
      {
        key: 'errors.team.forbidden',
      }
    )
  }

  private async teamOfSession(sessionId: string): Promise<Team> {
    const { teams } = await this.catalog()
    const team = teams.find((current) =>
      current.sessions.some(
        (session) =>
          session.id === sessionId &&
          current.members.some((member) => member.personId === session.personId)
      )
    )
    if (!team)
      throw userFacingError(
        'FORBIDDEN',
        'Source session is not a current canonical Team session.',
        {
          key: 'errors.team.forbidden',
        }
      )
    return team
  }

  private observe(
    completed: Promise<TeamDispatchOutcome>,
    authorization: TeamAuthorization,
    teamId: string,
    taskId: string,
    inputMessageId: string
  ): void {
    const recorded = completed.then(
      (outcome) => this.settle(authorization, teamId, taskId, inputMessageId, outcome),
      (error: unknown) =>
        this.settle(authorization, teamId, taskId, inputMessageId, {
          status: 'failed',
          reason: AppError.getMessage(error),
        })
    )
    this.settlements.set(inputMessageId, recorded)
    const release = (): void => {
      this.admissions.delete(inputMessageId)
      this.settlements.delete(inputMessageId)
    }
    void recorded.then(release, (error: unknown) => {
      this.settlementFailure ??= AppError.from(error)
      log.caught('团队运行收场回执未能保存，保留未确认投递', error)
      release()
    })
  }

  private async settle(
    authorization: TeamAuthorization,
    teamId: string,
    taskId: string,
    inputMessageId: string,
    outcome: TeamDispatchOutcome
  ): Promise<void> {
    const team = await this.options.store.update(
      authorization.account,
      teamId,
      null,
      (current) => {
        const task = findTask(current, taskId)
        const dispatch = task.dispatches.find((item) => item.inputMessageId === inputMessageId)!
        if (dispatch.settled) return
        dispatch.settled = { ...outcome, settledAt: Date.now() }
        task.updatedAt = Date.now()
        if (
          task.phase === 'open' &&
          task.result?.inputMessageId === inputMessageId &&
          outcome.status === 'completed'
        )
          task.phase = 'review'
      },
      authorization.assertCurrent
    )
    this.changed(team)
  }

  private changed(team: Team): void {
    try {
      this.options.onChanged?.(structuredClone(team))
    } catch (error) {
      log.caught('团队变更通知失败，组织事实已保存', error)
    }
  }

  private authorize(): TeamAuthorization {
    const lease = this.options.access.createLease()
    const account = this.options.account()
    if (!account)
      throw userFacingError('AUTH', 'Team operations require an authenticated account.', {
        key: 'errors.people.accountRequired',
      })
    const assertCurrent = (): void => {
      lease.assertCurrent()
      if (this.options.account() !== account)
        throw userFacingError('AUTH', 'Account changed during a Team operation.', {
          key: 'errors.people.accountChanged',
        })
    }
    assertCurrent()
    return { account, assertCurrent }
  }
}

/** 只取消观察者自己的等待，目标任务和实际结算回执继续由原 owner 持有。 */
function waitForSettlement(pending: Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = (): void => {
      signal.removeEventListener('abort', abort)
      reject(AppError.from(signal.reason))
    }
    signal.addEventListener('abort', abort, { once: true })
    void pending.then(
      () => {
        signal.removeEventListener('abort', abort)
        resolve()
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      }
    )
  })
}

function parse<T>(schema: z.ZodType<T>, request: unknown): T {
  const parsed = schema.safeParse(request)
  if (!parsed.success)
    throw userFacingError(
      'VALIDATION',
      'Team command does not match its current contract.',
      {
        key: 'errors.team.invalidRequest',
      },
      { cause: parsed.error }
    )
  return parsed.data
}

function assertMember(team: Team, personId: string): void {
  if (!team.members.some((member) => member.personId === personId))
    throw userFacingError('NOT_FOUND', 'Task Person is not a member of this Team.', {
      key: 'errors.team.memberUnavailable',
    })
}

function findTask(team: Team, taskId: string): TeamTask {
  const task = team.tasks.find((candidate) => candidate.id === taskId)
  if (!task)
    throw userFacingError('NOT_FOUND', 'Task does not exist in this Team.', {
      key: 'errors.team.taskUnavailable',
    })
  return task
}

function assertTaskOpen(task: TeamTask): void {
  if (task.phase !== 'open')
    throw userFacingError(
      'CONFLICT',
      'Task must be open before assigning, executing or submitting.',
      {
        key: 'errors.team.taskUnavailable',
      }
    )
}

function assertNoActiveDispatch(tasks: readonly TeamTask[]): void {
  if (tasks.some((task) => task.dispatches.some((dispatch) => !dispatch.settled)))
    throw userFacingError('CONFLICT', 'A task dispatch has not yet settled.', {
      key: 'errors.team.activeDispatch',
    })
}
