import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import { translateMessage } from '@/i18n/core/i18n.shared'
import { I18nContext } from '@/i18n/core/I18nContext'
import TasksPage from '@/pages/TasksPage'
import '@/styles/index.css'

const listeners = new Set()
const tasks = []
const runs = []
const commands = []
window.scheduledTaskProof = {
  commands,
  traceRequests: [],
  async trace({ sessionId }) {
    this.traceRequests.push(sessionId)
    const run = runs.find((item) => sessionId === 'scheduled-task:' + item.id)
    const live = run.status === 'running'
    const operation =
      run.trigger === 'trial'
        ? 'readChecklist'
        : this.traceRequests.filter((value) => value === sessionId).length > 1
          ? 'reviewOwnership'
          : 'readOwner'
    return Result.ok({
      sessionId,
      contextId: 'fixture',
      contexts: [],
      branches: [],
      omitted: 0,
      turns: [
        {
          turnId: 'turn-1',
          turn: 1,
          sequence: 1,
          model: 'fixture',
          response: live ? null : 'accepted',
          executions: [
            {
              executionId: 'exec-1',
              status: live ? 'running' : 'succeeded',
              kind: 'execute',
              durationMs: 20,
              source: 'check()',
              calls: [
                {
                  operation,
                  module: 'project',
                  input: '{}',
                  output: 'Ownership checked',
                  status: 'succeeded',
                  effect: 'none',
                },
              ],
            },
          ],
          agents: [],
          completions: [],
          gaps: [],
          states: [],
          admission: { inputTokens: null, outputTokens: null },
          timing: { observationMs: null, contextMs: null, modelMs: null, firstTextMs: null },
        },
      ],
    })
  },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  async list() {
    return Result.ok(structuredClone({ tasks, runs }))
  },
  async command(command) {
    commands.push(structuredClone(command))
    const task = tasks.find((item) => item.id === command.id)
    switch (command.action) {
      case 'save':
        if (task) {
          if (task.prompt !== command.draft.prompt)
            Object.assign(task, {
              enabled: false,
              readiness: 'trial-required',
              workflow: null,
              nextAt: null,
            })
          Object.assign(task, command.draft)
        } else
          tasks.push({
            ...command.draft,
            id: crypto.randomUUID(),
            enabled: false,
            nextAt: null,
            readiness: 'trial-required',
            workflow: null,
          })
        break
      case 'trial':
        task.readiness = 'ready'
        task.workflow = {
          version: 1,
          summary: 'Check the release gate.',
          steps: ['Read the checklist.'],
          successCriteria: ['Confirm ownership.'],
          blockedConditions: ['Missing owner.'],
          outputContract: 'Report',
        }
        runs.unshift({
          id: crypto.randomUUID(),
          taskId: command.id,
          startedAt: Date.now(),
          trigger: 'trial',
          status: 'completed',
          text: 'Trial passed. The workflow is ready.',
        })
        break
      case 'enable':
      case 'pause':
        task.enabled = command.action === 'enable'
        task.nextAt = task.enabled ? Date.now() + 3600000 : null
        task.readiness = task.enabled ? 'ready' : 'paused'
        break
      case 'run':
        runs.unshift({
          id: crypto.randomUUID(),
          taskId: command.id,
          startedAt: Date.now(),
          trigger: 'manual',
          status: 'running',
          workflowVersion: 1,
        })
        break
      case 'cancel':
        runs[0].status = 'cancelled'
        break
      case 'delete':
        tasks.splice(tasks.indexOf(task), 1)
        break
    }
    for (const listener of listeners) listener()
    return Result.ok(undefined)
  },
}

const locale = location.search.includes('zh') ? 'zh-CN' : 'en-US'
createRoot(document.getElementById('root')).render(
  <I18nContext.Provider
    value={{ locale, t: (key, params) => translateMessage(locale, key, params) }}
  >
    <TasksPage />
  </I18nContext.Provider>
)
