// 将当前团队的组织操作装配为人员工具，身份权限仍由团队服务持有。
import type { PersonCreateRequest, TeamSessionDescriptor } from '@velaros/ipc'
import { z } from 'zod'

import { createCapabilityModule } from '@velaros-ai/velaros'
import type {
  OperationContext,
  OperationDescriptor,
  OperationModuleDefinition,
  OperationSurface,
} from '@velaros-ai/velaros/kernel'
import { scriptContractCompiler } from '@velaros-ai/velaros/script'

import { userFacingError } from '@shared/UserFacingError'

import {
  TeamArchiveRequestSchema,
  TeamMemberAddRequestSchema,
  TeamMemberRemoveRequestSchema,
  TeamRulesUpdateRequestSchema,
  TeamTaskAssignRequestSchema,
  TeamTaskCancelRequestSchema,
  TeamTaskCreateRequestSchema,
  TeamTaskDispatchRequestSchema,
  TeamTaskResultRequestSchema,
  TeamTaskReviewInputSchema,
  TeamTaskWaitInputSchema,
} from '../../domain/rules/TeamRules'

import type { PeopleServiceApi } from './PeopleService'
import type { TeamSessionPort } from './TeamService'

interface TeamOperation {
  descriptor: Omit<OperationDescriptor, 'input'> & { hasInput: boolean }
  run(input: unknown, call: OperationContext): Promise<unknown>
}

const TeamDeclarations = `
  export interface Artifact { kind: 'file' | 'url'; label: string; path?: string; url?: string }
  export interface Task { id: string; title: string; description: string; acceptanceCriteria: string; assigneePersonId: string | null; dependsOnTaskIds: string[]; phase: 'open' | 'review' | 'accepted' | 'cancelled'; dispatches: {inputMessageId:string;sessionId:string;settled: {status:string;reason:string|null}|null}[]; result: {summary:string;artifacts:Artifact[]}|null }
  export interface Team { id: string; name: string; revision: number; rules: string; leaderPersonId: string; members:{personId:string;responsibility:string}[]; tasks:Task[] }
  export interface Revision { expectedRevision: number }
  /** 读取所属团队与最新revision；修改遇到CONFLICT时重新读取后决定下一步。 */
  /** @OperationEffect none */
  export function get(): Promise<Team>
  /** Leader查询人才模板与已有人；模板用于创建新人员，复用personId保留原经验。 */
  /** @OperationEffect none */
  export function catalog(): Promise<{ templates:{id:string;name:string;description:string;categoryPath:string[];tags:string[]}[];people:{id:string;name:string;templateId:string}[] }>
  /** Leader从模板创建人员并加入团队；失败后先查询catalog再复用已创建人员。 */
  /** @OperationEffect write */
  export function recruit(input: Revision & { name:string; templateId:string; responsibility:string }): Promise<Team>
  /** @OperationEffect write */
  export function addMember(input: Revision & {personId:string;responsibility:string}): Promise<Team>
  /** @OperationEffect write */
  export function removeMember(input: Revision & {personId:string}): Promise<Team>
  /** @OperationEffect write */
  export function updateRules(input: Revision & {rules:string}): Promise<Team>
  /** @OperationEffect write */
  export function archive(input: Revision & {archived:boolean}): Promise<Team>
  /** @OperationEffect write */
  export function createTask(input: Revision & {title:string;description:string;acceptanceCriteria:string;assigneePersonId:string|null;dependsOnTaskIds:string[];inputRefs:Artifact[]}): Promise<Team>
  /** @OperationEffect write */
  export function assignTask(input: Revision & {taskId:string;personId:string}): Promise<Team>
  /** 实际准入后返回；人员独立运行，Leader可继续组织其他任务，通过get查询真实收场。 */
  /** @OperationEffect write */
  export function dispatchTask(input: Revision & {taskId:string}): Promise<{team:Team;session:{id:string};inputMessageId:string}>
  /** 等待指定派发的真实收场及保存，不占用轮询；只取消当前等待不会取消人员工作。返回后检查结果与产物再验收。 */
  /** @OperationEffect none */
  export function waitForTask(input: {taskId:string;inputMessageId:string}): Promise<Team>
  /** 人员提交本次派发的产物；运行结束与Leader验收分开记录。 */
  /** @OperationEffect write */
  export function submitTaskResult(input: Revision & {taskId:string;inputMessageId:string;summary:string;artifacts:Artifact[]}): Promise<Team>
  /** @OperationEffect write */
  export function reviewTask(input: Revision & {taskId:string;decision:'accept'|'revise';reason:string}): Promise<Team>
  /** @OperationEffect write */
  export function cancelTask(input: Revision & {taskId:string}): Promise<Team>
`

export function createTeamOrganizationModule(options: {
  session: TeamSessionDescriptor
  port: TeamSessionPort
  people: Pick<PeopleServiceApi, 'catalog' | 'create'>
}): OperationModuleDefinition {
  const { session, port, people } = options
  const requireLeader = (): void => {
    if (session.purpose !== 'leader')
      throw userFacingError('FORBIDDEN', 'Only the Team Leader may manage staffing.', {
        key: 'errors.team.forbidden',
      })
  }
  const empty = z.strictObject({})
  const methods: Record<string, TeamOperation> = {
    get: operation(
      empty,
      '读取所属团队、成员、任务与实际派发结果。',
      false,
      () => port.get(),
      false
    ),
    submitTaskResult: operation(
      TeamTaskResultRequestSchema.omit({ teamId: true }),
      '提交本次任务的实际产物引用与说明；不等于验收通过。',
      true,
      (input) => port.submitTaskResult(input)
    ),
  }
  if (session.purpose === 'leader') {
    Object.assign(methods, {
      catalog: operation(
        empty,
        '检索可用人才模板与已有人。',
        false,
        async () => {
          requireLeader()
          return people.catalog()
        },
        false
      ),
      recruit: operation(
        z.strictObject({
          expectedRevision: z.number().int().positive(),
          templateId: z.string().min(1),
          name: z.string().trim().min(1).max(80),
          responsibility: z.string().max(32000),
        }),
        '从身份模板创建具有独立记忆主体的人员并加入团队。',
        true,
        async (input, call) => {
          requireLeader()
          const request: PersonCreateRequest = { name: input.name, templateId: input.templateId }
          const person = await people.create(request)
          call.recordEffect('committed')
          return port.addMember({
            expectedRevision: input.expectedRevision,
            personId: person.id,
            responsibility: input.responsibility,
          })
        }
      ),
      addMember: operation(
        TeamMemberAddRequestSchema.omit({ teamId: true }),
        '复用已有人员加入团队。',
        true,
        (input) => port.addMember(input)
      ),
      removeMember: operation(
        TeamMemberRemoveRequestSchema.omit({ teamId: true }),
        '移除团队成员关系。',
        true,
        (input) => port.removeMember(input)
      ),
      updateRules: operation(
        TeamRulesUpdateRequestSchema.omit({ teamId: true }),
        '更新本团队的协作规范。',
        true,
        (input) => port.updateRules(input)
      ),
      archive: operation(
        TeamArchiveRequestSchema.omit({ teamId: true }),
        '归档或恢复长期团队。',
        true,
        (input) => port.archive(input)
      ),
      createTask: operation(
        TeamTaskCreateRequestSchema.omit({ teamId: true }),
        '登记任务目标、负责人、依赖和验收标准。',
        true,
        (input) => port.createTask(input)
      ),
      assignTask: operation(
        TeamTaskAssignRequestSchema.omit({ teamId: true }),
        '为任务指定已有团队成员。',
        true,
        (input) => port.assignTask(input)
      ),
      dispatchTask: operation(
        TeamTaskDispatchRequestSchema.omit({ teamId: true }),
        '派发任务到独立人员工作会话。',
        true,
        (input, call) => port.dispatchTask(input, call.signal)
      ),
      waitForTask: operation(
        TeamTaskWaitInputSchema,
        '等待指定派发实际收场并读取已保存结果；执行完成不代表验收通过。',
        false,
        (input, call) => port.waitForTask(input, call.signal)
      ),
      reviewTask: operation(
        TeamTaskReviewInputSchema,
        '依据产物与检查结果验收或要求修订。',
        true,
        (input) => port.reviewTask(input)
      ),
      cancelTask: operation(
        TeamTaskCancelRequestSchema.omit({ teamId: true }),
        '取消任务并停止其当前执行。',
        true,
        (input) => port.cancelTask(input)
      ),
    } satisfies Record<string, TeamOperation>)
  }
  const contract = scriptContractCompiler.compile(TeamDeclarations, 'velaros:team')
  const surface: OperationSurface = {
    specifier: 'velaros:team',
    namespace: 'team',
    revision: '1',
    methods: Object.keys(methods),
    declarations: contract.declarations,
    template: `import {get} from 'velaros:team'\nconsole.log(await get())`,
    operations: Object.fromEntries(
      Object.entries(methods).map(([name, value]) => [
        name,
        { ...value.descriptor, input: contract.operations[name]!.input },
      ])
    ),
  }
  return createCapabilityModule({
    surface,
    instanceId: session.id,
    context: (call) => call,
    implementation: Object.fromEntries(
      Object.entries(methods).map(([name, value]) => [
        name,
        value.descriptor.hasInput
          ? value.run
          : (call: OperationContext) => value.run(undefined, call),
      ])
    ),
  })
}

function operation<T>(
  schema: z.ZodType<T>,
  summary: string,
  write: boolean,
  run: (input: T, call: OperationContext) => Promise<unknown>,
  hasInput = true
): TeamOperation {
  return {
    descriptor: {
      summary,
      output: { type: 'object', additionalProperties: true },
      effects: write ? 'write' : 'none',
      allowedModes: write ? ['execute'] : ['execute', 'observe'],
      hasInput,
    },
    run: async (input, call) => {
      call.recordEffect('none')
      const parsed = schema.parse(hasInput ? input : {})
      if (write) call.recordEffect('unknown')
      const result = await run(parsed, call)
      if (write) call.recordEffect('committed')
      return result
    },
  }
}
