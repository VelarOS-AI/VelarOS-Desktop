/**
 * P1-B：get_session_edit_log
 *
 * 列出本 agent run（当前会话）内所有通过工作区编辑工具写入的文件变更记录。
 * 包含工具名、路径、created 标志、新增/删除行数和 changeId，
 * 让模型不需要重新 read 文件就能确认"自己刚才到底改了什么"。
 */
import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import type { VelaTool } from './Types'
