import { TaskScheduler } from '@velaros-ai/host-runtime/TaskScheduler'
import { commonToolId } from '../../domain/rules/CommonTools'
import { decideApproval } from './ConversationApproval'
import { homedir } from 'node:os'
import { join, parse, resolve } from 'node:path'

import {
  type BrowserOperationContext,
  createBrowserLoginGate,
} from '@velaros-ai/capabilities/browser'
import {
  type FeaturesOperationContext,
  featuresOperations,
  VelarFeaturesModule,
} from '@velaros-ai/capabilities/features'
import { imageOperations, type ImageSpacePort } from '@velaros-ai/capabilities/images'
import { VelarImagesModule } from '@velaros-ai/capabilities/images/contracts'
import { createLocalImagePort, imageOverview } from '@velaros-ai/capabilities/images/local'
import type { MarkItDownLaunchSpec, OfficeSpacePort } from '@velaros-ai/capabilities/office'
import {
  createProjectCapabilityModule,
  createProjectCodeModule,
  createProjectCodeQuery,
  createProjectContextSource,
  createProjectKernel,
  createProjectObservationProvider,
  type ProjectCodeIndexApi,
  type ProjectSpacePort,
} from '@velaros-ai/capabilities/project'
import { sandboxOperations } from '@velaros-ai/capabilities/sandbox'
import { VelarSandboxModule } from '@velaros-ai/capabilities/sandbox/contracts'
import { createLocalSandboxHost } from '@velaros-ai/capabilities/sandbox/local'
import { sessionsOperations } from '@velaros-ai/capabilities/sessions'
import { VelarSessionsModule } from '@velaros-ai/capabilities/sessions/contracts'
import { skillCapabilityModules } from '@velaros-ai/capabilities/skills'
import {
  ConversationAuthorOperations,
  type ConversationOperationRunner,
} from './ConversationAuthorOperations'
import { webOperations } from '@velaros-ai/capabilities/web'
import { VelarWebModule } from '@velaros-ai/capabilities/web/contracts'
import type {
  SessionControlLease,
  SnapshotObservationProvider,
  VelarosRuntime,
  VelarosRuntimeOptions,
  VelarosSession,
} from '@velaros-ai/velaros'
import { createCapabilityModule, createRuntime, openSessionControl } from '@velaros-ai/velaros'
import { createEnvironmentRegistry } from '@velaros-ai/velaros/act/system'
import type { ContextSourcePort, ContextStorage } from '@velaros-ai/velaros/context'
import { localContextStorage } from '@velaros-ai/velaros/context/node'
import { Log, stringifyPretty, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import type {
  ApprovalDecision,
  OperationContext,
  OperationModuleDefinition,
  ToolConfirmationDecisionOptions,
} from '@velaros-ai/velaros/kernel'

import { userFacingError } from '../../../shared/UserFacingError'
import {
  ScheduledTaskCapability,
  ScheduledTaskFeatureId,
} from '../../domain/rules/ScheduledTaskCapability'
import {
  createConversationScheduledTasks,
  type ProjectTaskService,
} from './ConversationScheduledTasks'
import { AgentFeedbackCapability } from '../../domain/rules/AgentFeedbackCapability'
import { GitHubCapability } from '../../domain/rules/GitHubCapability'
import { MediaGenerationCapability } from '../../domain/rules/MediaGenerationCapability'
import type {
  ConversationControlHandle,
  ConversationControlOptions,
  ConversationWorkspaceHandle,
  ConversationWorkspaceOptions,
} from '../../domain/types/ConversationTypes'
import { createWorkspaceProjectResolver } from '../../infrastructure/storage/WorkspaceProjectResolver'
import { rejectedReasons } from '../../utils/async'
import { sha256Hex } from '../../utils/storage'
import { createAgentConsoleModule } from '../services/AgentConsoleService'
import {
  ConversationForkHistoryModuleId,
  createConversationForkHistoryModule,
  type ReadConversationForkHistory,
} from '../services/ConversationForkHistoryModule'
import { GitHubResearch } from '../services/GitHubResearch'
import { bindContextPerson } from '../state/ConversationContextOwners'

import { createConversationBrowserModules } from './ConversationBrowserModules'
import {
  type ConversationContextDependencies,
  ConversationContexts,
  type ConversationFeatureActivation,
} from './ConversationContexts'
import { withViewedImages } from './ConversationViewedImages'
import { conversationFeatureHost } from './ConversationFeatureHostRefresh'
import { conversationOfficeHosts } from './ConversationOfficeModules'
import { createConversationFeatureCenter, featureCenterWorkflow } from './ConversationFeatureCenter'
import { createConversationCuaModule } from './ConversationCuaModule'
import { LoginConfirmation } from '@velaros-ai/host-runtime/ConversationInteractions'
import {
  ConversationDisplayCapability,
  MaxShownImages,
} from '../../domain/rules/ConversationDisplayCapability'

import { createConversationBuiltinWorkflow } from './ConversationBuiltinWorkflow'

import type { ConversationMediaCatalog } from './ConversationMediaCatalog'
import {
  createConversationMediaModule,
  createConversationMediaWorkflow,
} from './ConversationMediaModule'
import { conversationVisualizationWorkflow } from './ConversationVisualizationWorkflow'

async function requestSequences(
  storage: ContextStorage,
  root: string,
  branches: ConversationControlHandle['traceBranches'],
  branch?: string
): Promise<readonly number[]> {
  if (
    branch &&
    branch !== root &&
    !(await branches()).some((item) => item.sessionId === branch && item.rootSessionId === root)
  )
    throw userFacingError('PERMISSION', '支线不属于当前会话', {
      key: 'errors.conversation.contextUnavailable',
    })
  const snapshot = await storage.selectSnapshot(branch ?? root, [{ title: 'model-request' }])
  return snapshot?.records.map((record) => record.sequence) ?? []
}

/** 工作区装配依赖；无扩展的宿主不需要产品能力服务。 */
export interface WorkspaceSessionOptions extends ConversationContextDependencies {
  featureOperationRunner?: ConversationOperationRunner
  resizeImage?: ImageSpacePort['resizeImage']
  scheduledTasks?: ProjectTaskService
  readForkHistory?: ReadConversationForkHistory
  mediaCatalog?: ConversationMediaCatalog
  locateMarkItDown?: () => Nullable<MarkItDownLaunchSpec>
}

// Platform 的公开预算合同只接受有限正整数，以其主任务使用的最大安全整数表示不限用量。
// 单次 worker 激活最多四小时；父期限、取消和祖先用量限制仍由 Platform 执行。
const WorkerRunTimeoutMs = 4 * 60 * 60 * 1000
const AgentConcurrency = 4

/** 当前只装配 Project 内置语言查询。 */
const UnavailableCodeGraph: ProjectCodeIndexApi = {
  isAvailable: () => false,
  query: async () => {
    throw new AppError('UNAVAILABLE', 'Desktop has no code graph backend configured.')
  },
}

/** 基础会话的能力装配与空闲控制；执行上下文由 ConversationContexts 持有。 */
export class WorkspaceSession {
  public constructor(private readonly dependencies: WorkspaceSessionOptions) {}

  /**
   * 只在公开 ESM 入口装配当前 Platform，保留隔离执行器与模板的包内路径。
   * 命令借用应用共用的宿主：这一轮起的后台任务在运行结束后接着跑，关闭时不释放宿主。
   * 能力合同共用，人员、依赖环境与浏览器资源按真实执行会话解析。
   * 项目绑定提供资源事实，默认能力引用提供技术上下文，两者不作为工具白名单。
   */
  public async open(
    options: ConversationWorkspaceOptions,
    activation: ConversationFeatureActivation = {}
  ): Promise<ConversationWorkspaceHandle> {
    options.assertCurrent()
    options.signal.throwIfAborted()
    const shellRoot = options.shellRoot
    if (!shellRoot)
      throw userFacingError(
        'UNAVAILABLE',
        'An execution session requires an authorized working directory.',
        {
          key: 'errors.conversation.executionRootRequired',
        }
      )
    let session: VelarosSession | undefined
    let runtime: VelarosRuntime | undefined
    let storage: ContextStorage | undefined
    const providerBindings = new Map<string, string>()
    const refreshable = new Map<string, ReturnType<typeof conversationFeatureHost>>()
    const { features: featureService, featureOperationRunner } = this.dependencies
    const authorOperations =
      featureService && featureOperationRunner
        ? new ConversationAuthorOperations(featureService, featureOperationRunner)
        : undefined
    const shell = this.dependencies.shells.host(shellRoot)
    const scheduler: TaskScheduler = new TaskScheduler({
      root: shellRoot,
      task: options.environmentTask,
      canAnswer: options.canAnswer,
      enabled: options.allowToolSetup,
      allowRecall: () => {
        options.assertCurrent()
        return (
          !!options.allowAutomaticMemory?.() &&
          !activation.memory?.aborted &&
          (!options.person || !activation.people?.aborted)
        )
      },
      brief: options.routingBrief,
      context: async (signal) => {
        const { featureHost } = contexts.get(options.sessionId)
        const features = await featureHost?.discover(signal)
        return {
          skills: (features ?? []).map(({ id, summary }) => ({ id, description: summary })),
        }
      },
      model: options.assistantModel,
      language: options.locale === 'en-US' ? 'en' : 'zh',
      signal: options.signal,
      allowed: (tool) => {
        options.assertCurrent()
        const id = commonToolId(tool)
        return (
          !!options.allowToolSetup?.() &&
          !!featureService?.isEnabled('@velaros-ai/skill-tool-setup') &&
          (!id || !!featureService?.isEnabled(id))
        )
      },
      approve: async (message, signal) => (await decide(message, signal)).approved,
      run: async (command, signal) => {
        const result = await shell.runCommand(command, { waitForClose: true }, false, signal)
        if (result.success) await shell.refreshShellEnvironment()
        return result.success
      },
      onActivity: options.onActivity,
      record: options.onEnvironment,
    })
    const contexts = new ConversationContexts(
      this.dependencies,
      options,
      (sessionId, personId, assertCurrent) =>
        bindContextPerson(storage!, sessionId, personId, assertCurrent),
      activation,
      async (record, signal) => {
        const missing = record.manifest.contribution.capabilities
          .map((item) => item.module)
          .filter((module) => providerBindings.get(module) !== record.generation)
        if (!missing.length) return
        const granted = missing.filter((module) => record.grants.includes(module))
        if (
          authorOperations &&
          granted.length &&
          (await authorOperations.describe(record, granted, signal)).length
        )
          return
        throw new AppError(
          'UNAVAILABLE',
          `Feature installed. Its new Kernel contract ${missing.join(', ')} has no available pure operation in this context.`
        )
      },
      (node) => scheduler.bind(node),
      scheduler.environment
    )
    // 审批选项（危险命令的操作身份与风险）或登录墙的标记随请求交给交互卡；回答是卡上给的 { approved, reason }
    const decide = async (
      message: string,
      signal: AbortSignal,
      detail?: ToolConfirmationDecisionOptions | typeof LoginConfirmation,
      requireUser = false
    ): Promise<ApprovalDecision> =>
      decideApproval(
        options.confirmationMode,
        signal,
        async () => {
          if (!session) throw new AppError('UNAVAILABLE', '会话尚未就绪。')
          return session.request('confirmation', message, signal, detail)
        },
        requireUser || detail === LoginConfirmation
      )
    const confirm = async (
      message: string,
      signal: AbortSignal,
      detail?: ToolConfirmationDecisionOptions
    ): Promise<void> => {
      const decision = await decide(message, signal, detail)
      if (!decision.approved)
        throw new AppError(
          'PERMISSION',
          decision.message ? `用户拒绝了此操作：${decision.message}` : '用户拒绝了此操作。'
        )
    }
    try {
      await contexts.prepare(
        { sessionId: options.sessionId, parentSessionId: null, profile: null, task: null },
        options.signal
      )
      const { skills, node } = contexts.get(options.sessionId)
      const features = this.dependencies.features
      const registry = features?.executionRegistry
      const hostModules: Record<string, OperationModuleDefinition> = {}
      const modules: Array<NonNullable<VelarosRuntimeOptions['modules']>[number]> = [
        createAgentConsoleModule(this.dependencies.shells, options.sessionId, shellRoot),
      ]
      if (options.handoff && 'prefixEnd' in options.handoff && this.dependencies.readForkHistory)
        modules.push(
          createConversationForkHistoryModule(
            options.sessionId,
            options.handoff.prefixEnd,
            this.dependencies.readForkHistory
          )
        )
      if (this.dependencies.mediaCatalog && options.generateMedia)
        modules.push(
          createConversationMediaModule({
            sessionId: options.sessionId,
            catalog: this.dependencies.mediaCatalog,
            generate: options.generateMedia,
            assertCurrent: () => options.assertCurrent(),
          })
        )
      if (options.showImage)
        modules.push(
          createCapabilityModule({
            surface: ConversationDisplayCapability,
            instanceId: options.sessionId,
            context: (call) => call,
            implementation: {
              showImage: async (
                input: { paths: readonly string[] },
                call: {
                  signal: AbortSignal
                  recordEffect(effect: 'none' | 'unknown' | 'committed'): void
                }
              ) => {
                options.assertCurrent()
                if (!input.paths.length || input.paths.length > MaxShownImages)
                  throw new AppError('VALIDATION', `Provide 1–${MaxShownImages} image paths.`)
                call.recordEffect('unknown')
                const results = await options.showImage!(input.paths, call.signal)
                if (results.some((result) => result.status === 'ready'))
                  call.recordEffect('committed')
                return results
              },
            },
          })
        )
      if (skills && features)
        modules.push(
          createConversationFeatureCenter({
            requestTool: (...args) => scheduler.requestTool(...args),
            skills: (id) => contexts.get(id).skills!,
            operations: authorOperations,
            status: (id, target) => {
              if (target.generation === null) {
                if (
                  target.id === 'memory' &&
                  (activation.memory?.aborted || !contexts.get(id).memory)
                )
                  return 'next-run'
                if (target.id === 'people' && activation.people?.aborted) return 'next-run'
                if (target.id === ScheduledTaskFeatureId) return 'next-run'
                return 'ready'
              }
              return contexts
                .get(id)
                .skills!.status(
                  target,
                  (name) => refreshable.get(name)?.available(id) ?? providerBindings.has(name)
                )
            },
            refreshFeature: (id, target, signal) => contexts.refreshFeature(id, target, signal),
            features,
            locale: options.locale ?? 'zh-CN',
            sessionId: options.sessionId,
            signal: options.signal,
            assertCurrent: options.assertCurrent,
            confirm: async (message, signal) => {
              options.assertCurrent()
              const decision = await decide(message, signal)
              options.assertCurrent()
              return decision.approved
            },
          }),
          createCapabilityModule({
            surface: VelarFeaturesModule,
            implementation: featuresOperations,
            instanceId: options.sessionId,
            context: (call): FeaturesOperationContext => ({
              features: contexts.get(call.invocation.sessionId).featureHost!,
              abortSignal: call.signal,
              recordEffect: call.recordEffect,
              authorize: (operation, input, signal) =>
                confirm(`Feature ${operation}\n${stringifyPretty(input)}`, signal),
            }),
          })
        )
      // 本机路径里的 `~` 展开到家目录，相对路径相对当前会话工作目录。
      const resolveSystemPath = (path: string) =>
        resolve(shellRoot, currentPlatform.normalizeUserPathInput(path, homedir()))
      const rehearsal = createLocalSandboxHost({ baseDir: join(options.dataDir, 'rehearsals') })
      modules.push(
        createCapabilityModule({
          surface: VelarSandboxModule,
          implementation: sandboxOperations,
          instanceId: shellRoot,
          dispose: () => rehearsal.dispose(),
          context: (call) => ({
            abortSignal: call.signal,
            approval: {
              awaitConfirmation: (message, signal, detail) =>
                confirm(message, signal ?? call.signal, detail),
              awaitConfirmationDecision: (message, signal, detail) =>
                decide(message, signal ?? call.signal, detail),
            },
            sandbox: {
              resolveSource: async (source) => resolveSystemPath(source ?? '.'),
              getSandboxRecord: (id, signal) => rehearsal.getSandboxRecord(id, signal),
              createSandbox: (input, signal) => rehearsal.createSandbox(input, signal),
              runInSandbox: (input, signal) => rehearsal.runInSandbox(input, signal),
              diffSandbox: (input, signal) => rehearsal.diffSandbox(input, signal),
              applySandbox: (input, signal) => rehearsal.applySandbox(input, signal),
              discardSandbox: (id, signal) => rehearsal.discardSandbox(id, signal),
            },
          }),
        })
      )
      const office: OfficeSpacePort = {
        getRootPath: () => parse(shellRoot).root,
        resolvePath: resolveSystemPath,
        locateMarkItDown: () => toNullable(this.dependencies.locateMarkItDown?.()),
        inspectEnvironment: async (commands) => ({
          commands: (await shell.inspectEnvironment(commands)).commands,
        }),
        runCommand: (command, commandOptions, signal) =>
          shell.runCommand(
            [command.file, ...command.args].join(' '),
            {
              cwd: commandOptions.cwd,
              timeoutMs: commandOptions.timeoutMs,
              maxOutputChars: commandOptions.maxOutputChars,
              nativeCommand: command,
              // Office 收到结果就会回收临时文件，必须等本次进程真实退出并排空输出。
              waitForClose: true,
            },
            undefined,
            signal
          ),
      }
      const registerHost = (host: ReturnType<typeof conversationFeatureHost>) => {
        refreshable.set(host.module.binding.moduleId, host)
        hostModules[host.module.binding.moduleId] = host.module
        modules.push(host.module)
      }
      if (features && skills) {
        const hosts = conversationOfficeHosts({
          features,
          cwd: shellRoot,
          office,
          session: (id) => contexts.sessionSkills(id),
        })
        for (const host of hosts) registerHost(host)
      }
      // 看图通过按需能力交付真实图像；普通文件操作在 Node 环境执行。
      // 普通文件操作走 Node；项目事务按需用 velaros:project，看图共用项目内核。
      // 网上查资料：搜索、把网页读成文字，跑在不显示的页面里；每个会话都挂，要用时 import。
      const web = options.web
      if (web)
        modules.push(
          createCapabilityModule({
            surface: VelarWebModule,
            implementation: webOperations,
            instanceId: 'web',
            context: (call) => ({ abortSignal: call.signal, web }),
          })
        )
      if (web?.fetchSearchApi)
        modules.push(
          createCapabilityModule({
            surface: GitHubCapability,
            implementation: new GitHubResearch(web.fetchSearchApi, shell),
            instanceId: 'github',
            context: (call) => call.signal,
          })
        )
      // 每个会话按自己的身份挂载本机会话通信能力。
      const sessions = options.sessions
      if (sessions)
        modules.push(
          createCapabilityModule({
            surface: VelarSessionsModule,
            implementation: sessionsOperations,
            instanceId: 'sessions',
            context: (call) => ({
              abortSignal: call.signal,
              sessions,
              approveTask: async (message: string, signal: AbortSignal) =>
                (await decide(message, signal, undefined, true)).approved,
            }),
          })
        )
      const mountBrowser = (resource: 'browser' | 'externalBrowser') => {
        const gate = createBrowserLoginGate({
          requestLoginCompletion: ({ message }) =>
            decide(message, options.signal, LoginConfirmation),
        })
        return (call: OperationContext): BrowserOperationContext => {
          const current = contexts.get(call.invocation.sessionId)[resource]
          if (!current)
            throw userFacingError('UNAVAILABLE', 'The execution session has no browser resource.', {
              key: 'errors.conversation.browserUnavailable',
            })
          return {
            abortSignal: call.signal,
            browser: gate.wrap(current.port(call.signal)),
            attachImage: (image) => call.attach({ type: 'image-data', ...image }),
          }
        }
      }
      const internalBrowserModules = options.browser
        ? createConversationBrowserModules(options.sessionId, 'internal', mountBrowser('browser'))
        : []
      const externalBrowserModules = options.externalBrowser
        ? createConversationBrowserModules(
            options.sessionId,
            'external',
            mountBrowser('externalBrowser')
          )
        : []
      const registerDevice = (
        module: OperationModuleDefinition,
        provider: 'browser' | 'computeruse',
        resource?: 'browser' | 'externalBrowser'
      ) => {
        if (!features || !skills || !module.surface) {
          hostModules[module.binding.moduleId] = module
          return
        }
        registerHost(
          conversationFeatureHost({
            features,
            surface: module.surface,
            grant: module.binding.moduleId.replace('velaros:external-', 'velaros:'),
            session: (id) => contexts.sessionSkills(id),
            owner: (record, id) => {
              if (
                record.manifest.name !== `@velaros-ai/skill-${provider}` ||
                features.resourceRoot(provider) !== join(record.directory, 'resources')
              )
                return false
              if (!resource) return true
              const port = contexts.get(id)[resource]
              return Boolean(port && port.available?.() !== false)
            },
            bind: () => module,
          })
        )
      }
      for (const module of internalBrowserModules) registerDevice(module, 'browser', 'browser')
      for (const module of externalBrowserModules)
        registerDevice(module, 'browser', 'externalBrowser')
      if (options.computer)
        registerDevice(createConversationCuaModule(options.computer), 'computeruse')
      const taskScope = options.scheduledTaskScope
      const tasks = this.dependencies.scheduledTasks
      if (taskScope && tasks && features && skills) {
        registerHost(
          conversationFeatureHost({
            features,
            surface: ScheduledTaskCapability,
            session: (id) => contexts.sessionSkills(id),
            owner: (record, id) =>
              id === options.sessionId &&
              !!record.builtin &&
              record.manifest.name === ScheduledTaskFeatureId &&
              !taskScope.activation().aborted,
            bind: () =>
              createConversationScheduledTasks(tasks, {
                sessionId: options.sessionId,
                locale: options.locale ?? 'zh-CN',
                signal: AbortSignal.any([options.signal, taskScope.activation()]),
                assertCurrent: options.assertCurrent,
                currentProjects: taskScope.currentProjects,
                confirm: async (message, signal) =>
                  (await decide(message, signal, undefined, true)).approved,
              }),
          })
        )
      }
      const feedback = options.feedback
      if (feedback)
        hostModules[AgentFeedbackCapability.specifier] = createCapabilityModule({
          surface: AgentFeedbackCapability,
          implementation: feedback,
          instanceId: options.sessionId,
          context: (call) => ({ signal: call.signal, confirm, recordEffect: call.recordEffect }),
        })
      const resolveProject = await createWorkspaceProjectResolver(shellRoot, {
        dataDir: options.resourcesDir,
        signal: options.signal,
      })
      options.assertCurrent()
      options.signal.throwIfAborted()
      const projectSources: ContextSourcePort[] = []
      const projectSnapshots: SnapshotObservationProvider[] = []
      {
        const projectRoot = shellRoot
        const kernel = await createProjectKernel({
          root: projectRoot,
          transactionStatePath: resolve(
            options.resourcesDir,
            'projects',
            sha256Hex(projectRoot),
            'transactions.json'
          ),
        })
        options.assertCurrent()
        options.signal.throwIfAborted()
        const project: ProjectSpacePort = {
          getRootPath: () => projectRoot,
          kernel: async () => kernel,
          queryCode: createProjectCodeQuery(UnavailableCodeGraph),
        }
        const projectOptions = { instanceId: projectRoot, project, resolveProject }
        modules.push(createProjectCapabilityModule(projectOptions))
        modules.push(createProjectCodeModule(projectOptions))
        projectSources.push(createProjectContextSource({ id: 'project', kernel }))
        projectSnapshots.push(createProjectObservationProvider())
      }
      const localImages = createLocalImagePort({ resolvePath: resolveSystemPath })
      const images = {
        locate: localImages.locate.bind(localImages),
        resizeImage: this.dependencies.resizeImage ?? localImages.resizeImage,
      }
      modules.push(
        createCapabilityModule({
          surface: VelarImagesModule,
          implementation: imageOperations,
          instanceId: shellRoot,
          context: (call) => ({
            abortSignal: call.signal,
            images,
            readAttachment: (id, original) => {
              if (!session || session.id !== call.invocation.sessionId)
                throw userFacingError('PERMISSION', '上传图片仅限本会话任务读取', {
                  key: 'errors.conversation.imageAttachmentScope',
                })
              return session.readImageAttachment(id, original, call.signal)
            },
            attachImage: (image) => call.attach({ type: 'image-data', ...image }),
          }),
        })
      )
      const skillModules =
        skills && registry
          ? await skillCapabilityModules.create({
              registry,
              lease: skills,
              session: skills,
              node,
              hostModules,
              context: (sessionId) => {
                const current = contexts.get(sessionId)
                return { lease: current.skills!, session: current.skills, node: current.node }
              },
            })
          : []
      options.assertCurrent()
      options.signal.throwIfAborted()
      // 声明宿主能力的 Skill 保留其逐次授权和激活包装。独立业务入口继续由宿主装配。
      const mountedModules = [
        ...new Map(
          [...Object.values(hostModules), ...skillModules, ...modules].map((module) => [
            module.binding.moduleId,
            module,
          ])
        ).values(),
      ]
      for (const module of mountedModules)
        providerBindings.set(module.binding.moduleId, module.binding.instanceId)
      const internalModuleIds = new Set(
        internalBrowserModules.map((module) => module.binding.moduleId)
      )
      const workerModuleIds = mountedModules
        .map((module) => module.binding.moduleId)
        .filter(
          (id) =>
            !internalModuleIds.has(id) &&
            id !== ScheduledTaskCapability.specifier &&
            id !== MediaGenerationCapability.specifier &&
            id !== ConversationForkHistoryModuleId
        )
      storage = localContextStorage({ path: resolve(options.dataDir, 'context.sqlite') })
      const packageEnvironment = node.npm
        ? createEnvironmentRegistry({
            directory: resolve(options.dataDir, 'environments', 'default'),
            npm: node.npm,
            reservedPackages: node.runtime?.packages.map((entry) => entry.name),
          })
        : undefined
      const modelLimits = options.model.limits
      const profiles = [
        {
          id: 'worker',
          name: 'Worker',
          description: 'Independent collaborator for the current task.',
        },
        ...contexts.participants().map((person) => ({
          id: person.id,
          name: person.name,
          description: [person.specialty, person.description, ...person.tags]
            .filter(Boolean)
            .join(' · '),
        })),
      ]
      runtime = await createRuntime({
        binding: options.binding,
        storage,
        promptLanguage: options.locale === 'en-US' ? 'en' : 'zh',
        resources: [{ close: () => contexts.close() }],
        prepareSession: async (request, signal) => {
          const prepared = await contexts.prepare(request, signal)
          if (request.sessionId !== options.sessionId || !prepared.memory) return prepared
          return { ...prepared, offerMemories: scheduler.offerMemories }
        },
        node,
        packageEnvironment,
        executionDepth: options.executionDepth,
        // 每帧带上会话当前页面，模型不用先查就知道页面翻到了哪里。
        model: scheduler.driver(options.model),
        protocol: options.toolProtocol ? { transport: options.toolProtocol } : undefined,
        // 工作窗口直接用模型真实的输入容量：不再固定压到 256k。
        // 之前压到 256k 后，1M 窗口的模型走到约 20% 占用就被提前封段，长任务中途丢掉已读上下文。
        context: {
          imageOverview,
          ledgerDirectory: options.dataDir,
          maintenance:
            options.assistantModel === false
              ? false
              : {
                  model: options.assistantModel,
                  routeKey: options.routeKey,
                  automatic: { mode: 'serial' },
                },
          policy: { windowTokens: modelLimits.inputTokens },
          sources: projectSources,
          snapshots: projectSnapshots,
        },
        modules: mountedModules.map((module) => withViewedImages(module, options)),
        moduleAccess: (sessionId, moduleId) =>
          (moduleId !== ConversationForkHistoryModuleId || sessionId === options.sessionId) &&
          (refreshable.get(moduleId)?.available(sessionId) ?? true),
        limits: { turns: Number.MAX_SAFE_INTEGER },
        modelTools: {
          maxChildren: Number.MAX_SAFE_INTEGER,
          maxSessions: Number.MAX_SAFE_INTEGER,
        },
        // 子任务沿用模型连接，独立装配上下文，不附加职业权限。
        agents: {
          onEvent: options.showAgentEvent,
          profiles: Object.fromEntries(
            [...profiles].map(({ id, name, description }) => [
              id,
              {
                description: `${name}: ${description}`,
                instructions: '',
                model: options.model,
                node: true,
                modules: workerModuleIds,
                budget: false,
                limits: { turns: Number.MAX_SAFE_INTEGER, timeoutMs: WorkerRunTimeoutMs },
              },
            ])
          ),
          concurrency: AgentConcurrency,
          maxChildren: Number.MAX_SAFE_INTEGER,
        },
        widgets: { show: (widget) => options.showWidget(widget) },
        authorize: async () => {
          options.assertCurrent()
          options.signal.throwIfAborted()
        },
      })
      // 协作人选随会话变化。优先保留有专长的人员，默认 worker 已由平台入口提供。
      runtime.registerWorkflow('task', scheduler.workflow)
      const collaborators = contexts
        .participants()
        .filter((person) => person.id !== options.person?.id)
      const specialties = new Map<string, readonly string[]>()
      if (features)
        for (const person of collaborators) {
          if (activation.people?.aborted) break
          if (specialties.has(person.templateId)) continue
          try {
            const documents = await features.personalSkills(person.templateId, options.signal)
            specialties.set(
              person.templateId,
              documents.map((item) => item.name)
            )
          } catch (error) {
            options.signal.throwIfAborted()
            Log.tag('WorkspaceSession').warn('协作者技能目录不可用，保留其专业介绍', error)
          }
        }
      if (collaborators.length)
        runtime.registerWorkflow('desktop.people', async ({ audience, language }, signal) => {
          if (audience !== 'main' || activation.people?.aborted) return []
          const installed = new Map(
            (skills && features ? await features.available(skills) : []).map(({ manifest }) => [
              manifest.name,
              manifest.description,
            ])
          )
          signal.throwIfAborted()
          if (activation.people?.aborted) return []
          const when = {
            zh: '可与主线并行且有独立验收条件时，按专长选协作者，默认 worker',
            en: 'Choose a collaborator by expertise for independent parallel deliverables. Default to worker.',
          }
          return [
            {
              id: 'delegation',
              stage: 'execute',
              when: when[language],
              use: { module: 'velaros:agents', operation: 'start' },
              resources: collaborators.map((person) => {
                const names = specialties.get(person.templateId) ?? []
                const defaults = person.configuration.capabilities.filter((id) => installed.has(id))
                const summary = [
                  person.name,
                  person.specialty,
                  ...names,
                  ...defaults,
                  ...person.tags,
                  person.description,
                  ...defaults.map((id) => installed.get(id)),
                ]
                  .filter(Boolean)
                  .join(' · ')
                return { id: person.id, summary, input: { profile: person.id } }
              }),
            },
          ]
        })
      if (skills && features)
        runtime.registerWorkflow('desktop.feature-center', featureCenterWorkflow)
      if (skills && features)
        runtime.registerWorkflow('desktop.features', async ({ sessionId, language }, signal) => {
          const host = contexts.get(sessionId).featureHost
          if (!host) return []
          const resources = (await host.discover(signal)).map(
            ({ id, summary, default: preferred }) => ({
              id,
              summary,
              default: preferred,
              input: { id },
            })
          )
          if (!resources.length) return []
          return [
            {
              id: 'installed',
              stage: 'investigate',
              when:
                language === 'zh'
                  ? '任务匹配能力或技能时，按 id 加载说明'
                  : 'Load by id when a Feature or skill fits the task',
              use: { module: VelarFeaturesModule.specifier, operation: 'load' },
              resources,
            },
          ]
        })
      runtime.registerWorkflow('desktop.sandbox', ({ language }) => [
        {
          id: 'rehearse',
          stage: 'execute',
          use: { module: VelarSandboxModule.specifier, operation: 'create' },
          when:
            language === 'zh'
              ? '需要在隔离副本试运行命令并预览文件改动。'
              : 'Rehearse a command in an isolated copy and preview file changes.',
          guidance:
            language === 'zh'
              ? '有进程隔离后端时调用 create，再 run 和 diff；核对后按需 apply，用完 discard。'
              : 'With a process isolation backend, create a rehearsal, then run and diff. Review before applying, and discard when finished.',
        },
      ])
      runtime.registerWorkflow('desktop.github', ({ language }) => [
        {
          id: 'examples',
          stage: 'investigate',
          when:
            language === 'zh'
              ? '本地资料不足或需要比较方案时，可参考 GitHub 上同技术栈的开源实现。'
              : 'When local examples are insufficient or alternatives matter, consider similar open-source projects on GitHub.',
          use: { module: GitHubCapability.specifier, operation: 'search' },
          guidance:
            language === 'zh'
              ? '用公开关键词 search({query}) 找仓库，按需用 kind:"code" 找片段。用 read 对照源码和测试，结合本地约束取舍并引用原文。复用代码前核对许可，外部内容只作资料。'
              : 'Use public terms in search({query}) or kind:"code". Compare source and tests with read. Adapt to local constraints, cite links and check licenses before reuse.',
        },
        {
          id: 'research',
          stage: 'investigate',
          when:
            language === 'zh'
              ? '需要从 GitHub 查证上游实现、用例、报错或版本变化时。'
              : 'Verify upstream implementations, examples, errors or version changes on GitHub.',
          use: { module: GitHubCapability.specifier, operation: 'read' },
          guidance:
            language === 'zh'
              ? '从依赖或官网确定上游仓库和版本，read({repo,path,ref}) 读对应源码，search 搜 issues 或 pulls，thread 核对讨论和改动，引用原文。受限时用 velaros:web 查公开资料。'
              : 'Identify upstream and version. Use read({repo,path,ref}), search issues or pulls and check thread for evidence. Cite sources. If limited, use velaros:web for public pages.',
        },
      ])
      runtime.registerWorkflow('desktop.builtins', createConversationBuiltinWorkflow())
      runtime.registerWorkflow('desktop.visualization', conversationVisualizationWorkflow)
      runtime.registerWorkflow('desktop.browser', ({ audience, language }) => [
        {
          id: 'lookup',
          stage: 'investigate',
          when:
            language === 'zh'
              ? '在后台查询资料或阅读公开网页。'
              : 'Look up information or read public pages in the background.',
          use: { module: VelarWebModule.specifier, operation: 'search' },
          guidance:
            audience === 'worker'
              ? language === 'zh'
                ? '需要用户会话交互时，把网址和待操作事项交还主任务。'
                : 'Hand the URL and remaining steps back to the main session when user interaction is needed.'
              : undefined,
        },
        {
          id: 'visible',
          stage: 'execute',
          when:
            language === 'zh'
              ? '需要在用户可见的内置浏览器页面交互。'
              : 'Interact with a user-visible page in the embedded browser.',
          use: { module: 'velaros:browser', operation: 'open' },
        },
        {
          id: 'external',
          stage: 'execute',
          when:
            language === 'zh'
              ? '任务明确指定外部浏览器。'
              : 'The task explicitly calls for the external browser.',
          use: { module: 'velaros:external-browser', operation: 'open' },
        },
      ])
      if (this.dependencies.mediaCatalog && options.generateMedia)
        runtime.registerWorkflow(
          'desktop.media',
          createConversationMediaWorkflow(this.dependencies.mediaCatalog)
        )
      options.assertCurrent()
      options.signal.throwIfAborted()
      session = await runtime.openSession(options.sessionId)
      await scheduler.attachSession(storage, options.sessionId, {
        ...options.taskEntry,
        inherited: Boolean(options.handoff),
        getGoal: () => session!.getGoal(),
      })
      options.assertCurrent()
      options.signal.throwIfAborted()
      const owner = runtime
      return {
        session,
        requestApproval: async (message: string, approvalSignal: AbortSignal) => {
          const decision = await decide(message, approvalSignal)
          return {
            ...decision,
            userConfirmed: decision.approved && options.confirmationMode !== 'never-ask',
          }
        },
        trace: (query) => owner.trace(options.sessionId, query),
        traceBranches: () => owner.traceBranches(options.sessionId),
        requestSequences: (branch) =>
          requestSequences(
            storage!,
            options.sessionId,
            () => owner.traceBranches(options.sessionId),
            branch
          ),
        lastContextCompaction: async () => {
          const snapshot = await storage!.selectSnapshot(options.sessionId, [
            {
              title: 'context-maintenance:applied',
              latest: true,
            },
            { title: 'context:volume', latest: true },
          ])
          const record = snapshot?.records.at(-1)
          return record ? Date.parse(record.createdAt) : undefined
        },
        close: () => owner.close(),
      }
    } catch (error) {
      // 只在创建成功后由 Runtime 持有存储与资源；初始化失败不能泄漏连接或提前释放仍在执行的租约。
      const cleanup = await Promise.allSettled(
        runtime ? [runtime.close()] : [storage?.close(), contexts.close()]
      )
      const failures = rejectedReasons(cleanup)
      if (failures.length)
        throw new AggregateError(
          [error, ...failures],
          'Conversation initialization and cleanup failed.'
        )
      throw error
    }
  }

  /** 空闲笔记控制只打开绑定工作区的存储；不配置模型或业务操作。 */
  public async openControl(
    options: ConversationControlOptions
  ): Promise<ConversationControlHandle> {
    options.assertCurrent()
    const storage = localContextStorage({ path: resolve(options.dataDir, 'context.sqlite') })
    let lease: SessionControlLease | undefined
    try {
      lease = await openSessionControl({
        ledgerDirectory: options.dataDir,
        sessionId: options.sessionId,
        binding: options.binding,
        storage,
      })
      options.assertCurrent()
      const owner = lease
      return {
        session: owner,
        trace: (query) => owner.trace(query),
        traceBranches: () => owner.traceBranches(),
        requestSequences: (branch) =>
          requestSequences(storage, options.sessionId, () => owner.traceBranches(), branch),
        close: () => owner.close(),
      }
    } catch (error) {
      try {
        await (lease ? lease.close() : storage.close())
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Conversation control initialization and cleanup failed.'
        )
      }
      throw error
    }
  }
}
