// 用途：真实人员界面与创建生命周期，仅控制 IPC 回执及界面翻译边界。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import { PeopleSurface } from '@/features/people/PeopleSurface'
import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import { getChatState, setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { selectFolderMemberSession } from '@/hooks/chat/state/session/chatFolderState'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const templates = [
  {
    id: '5399aefe-a406-4c95-9839-53b62c5f8caf',
    version: 1,
    origin: 'custom',
    name: 'Product',
    description: 'Define product requirements.',
    categoryPath: ['Product'],
    tags: ['requirements'],
    configuration: {
      instructions: 'Define the product scope and acceptance criteria.',
      preferences: { language: 'auto', responseStyle: 'concise' },
      capabilities: [],
      tools: ['velaros:web'],
    },
  },
  {
    id: 'c20d2d71-9eb1-4fde-b8bc-fec05a175d77',
    version: 1,
    origin: 'custom',
    name: 'Engineer',
    description: 'Implement software.',
    categoryPath: ['Engineering'],
    tags: ['development'],
    configuration: {
      instructions: 'Implement the requested software with focused validation.',
      preferences: { language: 'auto', responseStyle: 'concise' },
      capabilities: [],
      tools: ['velaros:project', 'velaros:code'],
    },
  },
]
if (new URLSearchParams(location.search).has('empty-templates')) templates.length = 0
const people = []
const requests = []
const templateRequests = []
const unhandled = []
const opened = []
const subscribe = () => () => {}
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

if (new URLSearchParams(location.search).has('work-records')) {
  const person = {
    id: 'e9212aa1-3122-4413-b75e-3cc7ca6adaad',
    name: 'Lin',
    templateId: templates[0].id,
    templateVersion: templates[0].version,
    createdAt: 1794182400000,
    configuration: structuredClone(templates[0].configuration),
  }
  people.push(person)
  const team = createFolder({ id: 'team' })
  const registered = createSession({
    id: 'registered',
    personId: person.id,
    folderId: team.id,
    title: 'Registered work',
  })
  const unregistered = createSession({
    id: 'unregistered',
    personId: person.id,
    folderId: team.id,
    title: 'Unregistered work',
  })
  setChatState({
    activeFolderId: team.id,
    folders: [{ ...team, memberSessionIds: [registered.id], activeMemberSessionId: registered.id }],
    sessions: [registered, unregistered],
  })
}

window.peopleProof = {
  ipc: {
    people: {
      getPeopleCatalog: async () => Result.ok(structuredClone({ templates, people })),
      createPerson: (input) =>
        new Promise((resolve) => {
          requests.push({ input: structuredClone(input), resolve, settled: false })
        }),
      savePersonTemplate: async (input) => {
        templateRequests.push(structuredClone(input))
        const template = {
          id: input.id ?? crypto.randomUUID(),
          version: input.expectedVersion + 1,
          origin: 'custom',
          name: input.name,
          description: input.description,
          categoryPath: input.categoryPath,
          tags: input.tags,
          configuration: input.configuration,
        }
        const previous = templates.findIndex((entry) => entry.id === template.id)
        if (previous < 0) templates.push(template)
        else templates[previous] = template
        return Result.ok(structuredClone(template))
      },
      onPeopleChanged: subscribe,
    },
    app: {
      account: {
        onCloudAccountSnapshotChanged: subscribe,
        onCloudAccountSessionInvalidated: subscribe,
      },
    },
  },
  settings: {
    listFeatures: async () => Result.ok([]),
    onFeaturesChanged: subscribe,
  },
  completeCreation(index) {
    const request = requests[index]
    if (!request || request.settled) throw new Error('Creation receipt is not pending')
    const template = templates.find((item) => item.id === request.input.templateId)
    const person = {
      id: 'e9212aa1-3122-4413-b75e-3cc7ca6adaad',
      name: request.input.name,
      templateId: template.id,
      templateVersion: template.version,
      createdAt: 1794182400000,
      configuration: structuredClone(template.configuration),
    }
    request.settled = true
    people.push(person)
    request.resolve(Result.ok(structuredClone(person)))
  },
  selectUnregistered() {
    const state = getChatState()
    return selectFolderMemberSession(state, 'unregistered') === state
  },
  snapshot() {
    return {
      requests: requests.map(({ input, settled }) => ({ input, settled })),
      people: structuredClone(people),
      templates: structuredClone(templates),
      templateRequests: structuredClone(templateRequests),
      unhandled: [...unhandled],
      opened: [...opened],
    }
  },
}

createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={[`/people${location.search}`]}>
    <GlobalMessageProvider>
      <PeopleSurface onOpenWork={(folderId, sessionId) => opened.push({ folderId, sessionId })} />
    </GlobalMessageProvider>
  </MemoryRouter>
)
