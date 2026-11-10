/** 团队输入、盘上结构与跨成员、任务、会话的关系不变量。 */
import { isAbsolute } from 'node:path'

import type { Team, WorkbenchBinding } from '@velaros/ipc'
import { z } from 'zod'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'

import { PersonIdSchema } from './PeopleRules'

export const TeamStorageLimits = Object.freeze({
  bytes: 16 * 1024 * 1024,
  teams: 256,
  members: 256,
  tasks: 4096,
  sessions: 16384,
  dispatches: 1024,
  references: 256,
  title: 160,
  text: 32000,
  rules: 64000,
  path: 32768,
})

const IdentitySchema = z.string().uuid()
const TimestampSchema = z.number().int().nonnegative().safe()
const RevisionSchema = z.number().int().positive().safe()
const TitleSchema = z.string().trim().min(1).max(TeamStorageLimits.title)
const TextSchema = z.string().trim().min(1).max(TeamStorageLimits.text)
const WebUrlSchema = z
  .string()
  .url()
  .max(TeamStorageLimits.path)
  .refine((value) => {
    const protocol = new URL(value).protocol
    return protocol === 'https:' || protocol === 'http:'
  })

const WorkbenchBindingSchema: z.ZodType<WorkbenchBinding> = z
  .strictObject({
    space: z.string().refine(spaceRegistry.isRegistered),
    workspaceRoot: z.string().min(1).max(TeamStorageLimits.path).refine(isAbsolute).nullable(),
    browserSiteUrl: WebUrlSchema.nullable(),
  })
  .superRefine((binding, context) => {
    const descriptor = spaceRegistry.resolve(binding.space)
    if (descriptor?.binding === 'root' && !binding.workspaceRoot)
      context.addIssue({ code: 'custom', message: 'Project binding requires an absolute root.' })
    if (descriptor?.binding === 'site' && !binding.browserSiteUrl)
      context.addIssue({ code: 'custom', message: 'Browser binding requires a site URL.' })
  })

const ArtifactReferenceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('file'),
    label: TitleSchema,
    path: z.string().trim().min(1).max(TeamStorageLimits.path),
  }),
  z.strictObject({ kind: z.literal('url'), label: TitleSchema, url: WebUrlSchema }),
])
const ArtifactReferencesSchema = z.array(ArtifactReferenceSchema).max(TeamStorageLimits.references)
const DependencyIdsSchema = z.array(IdentitySchema).max(TeamStorageLimits.tasks).refine(unique)
const DispatchOutcomeSchema = z.strictObject({
  status: z.enum(['completed', 'failed', 'cancelled', 'waiting', 'interrupted']),
  reason: z.string().max(TeamStorageLimits.text).nullable(),
})
const ReviewDetailsSchema = z
  .strictObject({
    decision: z.enum(['accept', 'revise']),
    reason: z.string().trim().max(TeamStorageLimits.text),
  })
  .refine((review) => review.decision === 'accept' || review.reason.length > 0, {
    message: 'Revision requires an explanation.',
    path: ['reason'],
  })
const SessionDescriptorSchema = z.strictObject({
  id: IdentitySchema,
  teamId: IdentitySchema,
  personId: PersonIdSchema,
  taskId: IdentitySchema.nullable(),
  purpose: z.enum(['leader', 'task']),
  binding: WorkbenchBindingSchema,
  createdAt: TimestampSchema,
})
const TaskSchema = z.strictObject({
  id: IdentitySchema,
  title: TitleSchema,
  description: TextSchema,
  acceptanceCriteria: TextSchema,
  assigneePersonId: PersonIdSchema.nullable(),
  dependsOnTaskIds: DependencyIdsSchema,
  inputRefs: ArtifactReferencesSchema,
  phase: z.enum(['open', 'review', 'accepted', 'cancelled']),
  dispatches: z
    .array(
      z.strictObject({
        inputMessageId: IdentitySchema,
        sessionId: IdentitySchema,
        createdAt: TimestampSchema,
        settled: DispatchOutcomeSchema.extend({ settledAt: TimestampSchema }).nullable(),
      })
    )
    .max(TeamStorageLimits.dispatches),
  result: z
    .strictObject({
      inputMessageId: IdentitySchema,
      summary: TextSchema,
      artifacts: ArtifactReferencesSchema,
      personId: PersonIdSchema,
      submittedAt: TimestampSchema,
    })
    .nullable(),
  review: ReviewDetailsSchema.safeExtend({ reviewedAt: TimestampSchema }).nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})

export const TeamSchema: z.ZodType<Team> = z
  .strictObject({
    id: IdentitySchema,
    name: TitleSchema,
    rules: z.string().max(TeamStorageLimits.rules),
    binding: WorkbenchBindingSchema,
    leaderPersonId: PersonIdSchema,
    leaderSessionId: IdentitySchema,
    members: z
      .array(
        z.strictObject({
          personId: PersonIdSchema,
          responsibility: z.string().trim().max(TeamStorageLimits.text),
        })
      )
      .min(1)
      .max(TeamStorageLimits.members),
    tasks: z.array(TaskSchema).max(TeamStorageLimits.tasks),
    sessions: z.array(SessionDescriptorSchema).min(1).max(TeamStorageLimits.sessions),
    archivedAt: TimestampSchema.nullable(),
    revision: RevisionSchema,
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .superRefine(validateTeamRelations)

export const TeamStateSchema = z
  .strictObject({
    version: z.literal(1),
    accountHash: z.string().regex(/^[a-f0-9]{64}$/u),
    teams: z.array(TeamSchema).max(TeamStorageLimits.teams),
  })
  .superRefine((state, context) => {
    if (
      !unique(state.teams.map((team) => team.id)) ||
      !unique(state.teams.flatMap((team) => team.sessions.map((session) => session.id)))
    )
      context.addIssue({ code: 'custom', message: 'Team and session identities must be unique.' })
  })

export const TeamRequestSchema = z.strictObject({ teamId: IdentitySchema })
const MutationShape = { teamId: IdentitySchema, expectedRevision: RevisionSchema }
const TaskMutationShape = { ...MutationShape, taskId: IdentitySchema }
export const TeamCreateRequestSchema = z.strictObject({
  expectedRevision: z.literal(0),
  name: TitleSchema,
  leaderPersonId: PersonIdSchema,
  binding: WorkbenchBindingSchema,
})
export const TeamRulesUpdateRequestSchema = z.strictObject({
  ...MutationShape,
  rules: z.string().max(TeamStorageLimits.rules),
})
export const TeamArchiveRequestSchema = z.strictObject({ ...MutationShape, archived: z.boolean() })
export const TeamMemberAddRequestSchema = z.strictObject({
  ...MutationShape,
  personId: PersonIdSchema,
  responsibility: z.string().trim().max(TeamStorageLimits.text),
})
export const TeamMemberRemoveRequestSchema = z.strictObject({
  ...MutationShape,
  personId: PersonIdSchema,
})
export const TeamTaskCreateRequestSchema = z.strictObject({
  ...MutationShape,
  title: TitleSchema,
  description: TextSchema,
  acceptanceCriteria: TextSchema,
  assigneePersonId: PersonIdSchema.nullable(),
  dependsOnTaskIds: DependencyIdsSchema,
  inputRefs: ArtifactReferencesSchema,
})
export const TeamTaskAssignRequestSchema = z.strictObject({
  ...TaskMutationShape,
  personId: PersonIdSchema,
})
export const TeamTaskDispatchRequestSchema = z.strictObject(TaskMutationShape)
export const TeamTaskWaitInputSchema = z.strictObject({
  taskId: IdentitySchema,
  inputMessageId: IdentitySchema,
})
export const TeamTaskResultRequestSchema = z.strictObject({
  ...TaskMutationShape,
  inputMessageId: IdentitySchema,
  summary: TextSchema,
  artifacts: ArtifactReferencesSchema,
})
/** 模型端口从规范来源取得 teamId，保留与用户入口相同的验收意见规则。 */
export const TeamTaskReviewInputSchema = ReviewDetailsSchema.safeExtend({
  expectedRevision: RevisionSchema,
  taskId: IdentitySchema,
})
export const TeamTaskReviewRequestSchema = TeamTaskReviewInputSchema.safeExtend({
  teamId: IdentitySchema,
})
export const TeamTaskCancelRequestSchema = z.strictObject(TaskMutationShape)

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length
}

function validateTeamRelations(team: Team, context: z.RefinementCtx): void {
  const reject = (message: string): void => context.addIssue({ code: 'custom', message })
  const members = new Set(team.members.map((member) => member.personId))
  const sessions = new Map(team.sessions.map((session) => [session.id, session]))
  const tasks = new Map(team.tasks.map((task) => [task.id, task]))
  const leader = sessions.get(team.leaderSessionId)
  if (
    members.size !== team.members.length ||
    tasks.size !== team.tasks.length ||
    sessions.size !== team.sessions.length ||
    !members.has(team.leaderPersonId) ||
    leader?.purpose !== 'leader' ||
    leader.personId !== team.leaderPersonId ||
    team.sessions.filter((session) => session.purpose === 'leader').length !== 1
  )
    reject('Team member, task, session or Leader identity is inconsistent.')
  const dispatchIds = team.tasks.flatMap((task) =>
    task.dispatches.map((item) => item.inputMessageId)
  )
  if (!unique(dispatchIds)) reject('Input identities must be unique within a Team.')
  for (const session of team.sessions) {
    if (
      session.teamId !== team.id ||
      (session.purpose === 'leader' ? session.taskId !== null : !tasks.has(session.taskId!))
    )
      reject('Session ownership must resolve to this Team and its task.')
  }
  for (const task of team.tasks) {
    if (task.dependsOnTaskIds.some((id) => id === task.id || !tasks.has(id)))
      reject('Task dependencies must refer to other tasks in the same Team.')
    if (
      (task.phase === 'open' || task.phase === 'review') &&
      task.assigneePersonId !== null &&
      !members.has(task.assigneePersonId)
    )
      reject('An unfinished task requires a current Team member.')
    if (task.dispatches.filter((item) => !item.settled).length > 1)
      reject('A task can only have one unsettled dispatch.')
    for (const dispatch of task.dispatches) {
      const session = sessions.get(dispatch.sessionId)
      if (session?.purpose !== 'task' || session.taskId !== task.id)
        reject('Task dispatch must reference its canonical task session.')
    }
    const latest = task.dispatches.at(-1)
    const result = task.result
    const resultSession = latest ? sessions.get(latest.sessionId) : undefined
    if (
      result &&
      (result.inputMessageId !== latest?.inputMessageId ||
        result.personId !== resultSession?.personId)
    )
      reject('Task result must come from its latest dispatch and Person.')
    if (
      (task.phase === 'review' || task.phase === 'accepted') &&
      (!result || latest?.settled?.status !== 'completed')
    )
      reject('Review requires a submitted result and completed execution.')
    if (task.phase === 'accepted' && task.review?.decision !== 'accept')
      reject('Accepted tasks require an explicit acceptance record.')
  }
  const remaining = new Map(team.tasks.map((task) => [task.id, task.dependsOnTaskIds.length]))
  const dependents = new Map<string, string[]>()
  for (const task of team.tasks)
    for (const dependency of task.dependsOnTaskIds)
      dependents.set(dependency, [...(dependents.get(dependency) ?? []), task.id])
  const ready = team.tasks.filter((task) => !task.dependsOnTaskIds.length).map((task) => task.id)
  let visited = 0
  for (let index = 0; index < ready.length; index += 1) {
    visited += 1
    for (const dependent of dependents.get(ready[index]) ?? []) {
      const count = remaining.get(dependent)! - 1
      remaining.set(dependent, count)
      if (count === 0) ready.push(dependent)
    }
  }
  if (visited !== team.tasks.length) reject('Task dependencies must not contain a cycle.')
}
