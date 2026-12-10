import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import TasksPage from '@/pages/TasksPage'

const listeners = new Set()
const tasks = []
const runs = []
const commands = []
window.scheduledTaskProof = {
  commands,
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  async list() {
    return Result.ok(structuredClone({ tasks, runs }))
  },
  async command(command) {
    commands.push(structuredClone(command))
    switch (command.action) {
      case 'save':
        tasks.push({
          ...command.draft,
          id: 'task-1',
          nextAt: null,
          readiness: 'trial-required',
          workflow: null,
        })
        break
      case 'trial':
        tasks[0].readiness = 'ready'
        tasks[0].workflow = { version: 1 }
        runs.push({
          id: 'run-trial',
          taskId: command.id,
          startedAt: Date.now(),
          trigger: 'trial',
          status: 'completed',
          text: 'Trial passed. The workflow is ready.',
        })
        break
      case 'run':
        runs.push({
          id: 'run-1',
          taskId: command.id,
          startedAt: Date.now(),
          trigger: command.action,
          status: 'completed',
          text: 'Check passed. The rollback owner is Mei.',
        })
        break
      case 'delete':
        tasks.splice(0)
        runs.splice(0)
        break
    }
    for (const listener of listeners) listener()
    return Result.ok(undefined)
  },
}

createRoot(document.getElementById('root')).render(<TasksPage />)
