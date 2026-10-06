import type { SkillInstallRequest } from '@velaros-ai/velaros/skills/contracts'

/** 一次可取消的用户安装；目录来自本机文件选择器。 */
export interface DesktopSkillInstallRequest extends SkillInstallRequest {
  requestId: string
}
