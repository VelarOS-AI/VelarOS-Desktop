import { installedCommand, findExecutable } from '@velaros-ai/host-runtime/EnvironmentManager'
import type { DesktopFeature } from '@velaros/ipc'
import { commonTools } from '../../domain/rules/CommonTools'
// 仅查固定命令的文件属性，不执行候选程序，也不把本机路径返回给渲染进程。
export async function withLocalTools(features: readonly DesktopFeature[], directories?: string[]) {
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : ['']
  return Promise.all(
    features.map(async (feature) => {
      const tool = feature.builtin && commonTools.get(feature.id)
      if (!tool) return feature
      const file = directories
        ? await findExecutable(tool.commands, directories, extensions)
        : await installedCommand(tool.commands)
      return { ...feature, localTool: { available: !!file, url: tool.url } }
    })
  )
}

export async function localInterpreters() {
  const [python, bash] = await Promise.all([
    installedCommand(['python3', 'python']),
    installedCommand(['bash']),
  ])
  return {
    pythonExecutable: python ?? false,
    interpreters: { bash: bash ? { executable: bash, extension: 'sh' } : false },
  } as const
}
