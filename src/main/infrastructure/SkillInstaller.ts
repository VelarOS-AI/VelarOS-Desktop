import {
  createNpmSkillInstaller,
  type NpmSkillInstallerOptions,
  type SkillDependencyInstaller,
} from '@velaros-ai/velaros/skills'

/** 安装后的暂存目录会移动；通过宿主环境让 npm 复制 file: 依赖，避免发布后链接失效。 */
export function createDesktopSkillInstaller(
  options: NpmSkillInstallerOptions
): SkillDependencyInstaller {
  const { host } = options
  return createNpmSkillInstaller({
    ...options,
    host: {
      runCommand: (command, request, allowDangerous, signal) =>
        host.runCommand(
          command,
          {
            ...request,
            environment: { ...request?.environment, npm_config_install_links: 'true' },
          },
          allowDangerous,
          signal
        ),
      listBackgroundTasks: (query) => host.listBackgroundTasks(query),
      refreshShellEnvironment: () => host.refreshShellEnvironment(),
      terminateBackgroundTask: (request) => host.terminateBackgroundTask(request),
    },
  })
}
