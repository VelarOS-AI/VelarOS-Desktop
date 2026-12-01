import { createHash } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

import { createProjectKernel, type ProjectSpacePort } from '@velaros-ai/capabilities/project'
import { AppError } from '@velaros-ai/velaros/core/error'

/** 按会话持有跨项目内核及私有事务状态，不扩大 Node 权限。 */
export async function createWorkspaceProjectResolver(
  root: Nullable<string>,
  options: { dataDir: string; signal: AbortSignal }
) {
  await mkdir(options.dataDir, { recursive: true })
  // Desktop 当前为全本机访问；确认模式不是文件沙箱。每次调用仍核取消与真实根。
  // 内核按本次句柄缓存，事务落到宿主私有目录；不改变会话历史归属或 Node 隔离。
  const defaultProjectRoot = root ? await realpath(root) : undefined
  const projects = new Map<string, Promise<ProjectSpacePort>>()
  const resolveProject = async (
    requestedRoot: string,
    call: { write: boolean; signal: AbortSignal; currentProject: ProjectSpacePort }
  ): Promise<ProjectSpacePort> => {
    options.signal.throwIfAborted()
    call.signal.throwIfAborted()
    const projectRoot = await realpath(requestedRoot)
    options.signal.throwIfAborted()
    call.signal.throwIfAborted()
    // 当前全本机策略授权同根操作后借用 Platform 端口，不创建或销毁第二内核。
    const currentRoot = await realpath(call.currentProject.getRootPath())
    options.signal.throwIfAborted()
    call.signal.throwIfAborted()
    if (projectRoot === defaultProjectRoot && projectRoot === currentRoot)
      return call.currentProject
    const privateRelative = relative(projectRoot, await realpath(options.dataDir))
    if (
      privateRelative !== '..' &&
      !privateRelative.startsWith(`..${sep}`) &&
      !isAbsolute(privateRelative)
    )
      throw new AppError('PERMISSION', 'Project root must not contain runtime state')
    let project = projects.get(projectRoot)
    if (!project) {
      project = createProjectKernel({
        root: projectRoot,
        transactionStatePath: resolve(
          options.dataDir,
          'projects',
          createHash('sha256').update(projectRoot).digest('hex'),
          'transactions.json'
        ),
      }).then(
        (kernel): ProjectSpacePort => ({
          getRootPath: () => projectRoot,
          kernel: async () => kernel,
          queryCode: async () => {
            throw new AppError('UNAVAILABLE', 'Cross-project code intelligence is unavailable')
          },
        })
      )
      projects.set(projectRoot, project)
    }
    try {
      return await project
    } catch (error) {
      if (projects.get(projectRoot) === project) projects.delete(projectRoot)
      throw error
    }
  }

  return resolveProject
}
