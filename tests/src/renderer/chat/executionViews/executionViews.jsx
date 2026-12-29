import { createContext, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { WorkerThreadPanel } from '@/components/chat/conversation/worker-threads/WorkerThreadPanel'
import { TaskRunConversation } from '@/features/tasks/TaskRunConversation'
import { taskScriptBlock } from '@/features/tasks/taskRunConversation.pure'
import { I18nProvider } from '@/i18n/core/I18nProvider'

import '@/styles/index.css'

const execution = {
  executionId: 'exec',
  kind: 'execute',
  status: 'failed',
  durationMs: 42,
  source: '// 检查仓库状态\nconsole.log("source-demo")',
  sourceTruncated: false,
  failure: { message: 'write EPIPE' },
  calls: [
    {
      module: 'node',
      operation: 'execute',
      status: 'failed',
      input: '',
      output: 'output-demo',
      truncated: false,
    },
  ],
}
const thread = {
  threadId: 'agent',
  agentName: 'Agent',
  title: '检查发布脚本',
  status: 'failed',
  input: '检查发布脚本',
  error: 'agent-failure',
  startedAt: 1,
  updatedAt: 2,
  messages: [
    {
      id: 'answer',
      role: 'assistant',
      timestamp: 2,
      blocks: [taskScriptBlock('agent', execution, false)],
    },
  ],
}
const run = { id: 'run', startedAt: 1, finishedAt: 2, status: 'completed', text: '检查结束' }
const Preferences = createContext(null)
window.preferences = Preferences
window.traceFor = (branch) => ({
  branches: [],
  page: {
    turns: [
      {
        turnId: branch ?? 'task',
        response: 'accepted',
        message: '',
        executions: [
          {
            ...execution,
            executionId: branch ?? 'task',
            source: branch ? '// 支线检查\nconsole.log("source-demo")' : execution.source,
          },
        ],
        agents: branch
          ? []
          : [
              {
                sessionId: 'branch',
                task: '查看支线',
                profile: 'worker',
                status: 'completed',
                answer: 'ok',
              },
            ],
      },
    ],
  },
})

function Views() {
  const [debugFeaturesEnabled, setDebug] = useState(false)
  return (
    <Preferences.Provider value={{ locale: 'zh-CN', debugFeaturesEnabled }}>
      <I18nProvider>
        <button id="debug" onClick={() => setDebug(!debugFeaturesEnabled)}>
          Debug
        </button>
        <section id="worker">
          <WorkerThreadPanel sessionId="main" variant="side" threads={[thread]} />
        </section>
        <section id="task">
          <TaskRunConversation run={run} />
        </section>
      </I18nProvider>
    </Preferences.Provider>
  )
}
createRoot(document.getElementById('root')).render(<Views />)
