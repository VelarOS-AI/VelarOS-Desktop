// 普通工作台沿用原页面布局，启动与创建由应用入口统一组合。
import type { ReactElement } from 'react'

import {
  ExecutionWorkbench,
  type ExecutionWorkbenchProps,
} from '@/features/workbench/ExecutionWorkbench'

export default function ChatPage(props: ExecutionWorkbenchProps): ReactElement {
  return <ExecutionWorkbench {...props} />
}
