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
        tasks.push({ ...command.draft, id: 'task-1', nextAt: Date.now() + 300_000 })
        break
      case 'run':
        runs.push({
          id: 'run-1',
          taskId: command.id,
          startedAt: Date.now(),
          trigger: 'manual',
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
