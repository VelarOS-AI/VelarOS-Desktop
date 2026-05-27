import { z } from 'zod'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

/** 构建系统工具安装申请的确认文案。 */
export function buildSystemToolInstallApplicationMessage(input: {
  label: string
  command: string
  reason: string
  installCommand: string
}): string {
  // 多行文案直接交给 confirmation UI 展示，让用户能看到安装命令和用途。
  return [
    '系统工具安装申请',
    '',
    `工具：${input.label}`,
    `缺失命令：${input.command}`,
    `用途：${input.reason}`,
    '',
    '安装命令：',
    input.installCommand,
    '',
    '同意后会立即执行这条命令，并把安装结果回传给模型。',
    '拒绝后模型会尝试其他完成方式；如果没有可行替代，会说明原因并结束本次对话。',
  ].join('\n')
}

