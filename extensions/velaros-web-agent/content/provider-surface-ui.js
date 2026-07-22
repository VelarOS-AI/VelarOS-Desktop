;(() => {
  const INSTALL_KEY = '__velarosProviderSurfaceUiV2__'
  if (globalThis[INSTALL_KEY]) return
  Object.defineProperty(globalThis, INSTALL_KEY, { value: true, configurable: false })

  const CHANNEL = 'velaros-web-agent-network-v10'
  const STORAGE_KEY = 'velarosProviderWorkspaceBindingsV1'
  const COMPOSER_BUTTON_ATTRIBUTE = 'data-velaros-workspace-button'
  const toolStates = new Map()
  const bindings = Object.create(null)
  let selectorHost = null
  let selectorAnchor = null
  let composerButtonHost = null
  let catalog = null
  let catalogError = null
  let catalogLoading = false
  let mutationQueued = false
  let bindingsLoaded = false
  let pendingDraftBindingId = null
  let lastSyncedRoute = null
  let lastSyncedBindingId = null

  const isChinese = /^zh(?:-|$)/iu.test(navigator.language || '')
  const copy = isChinese
    ? {
        menuTitle: 'VelarOS 工作区',
        menuEmpty: '选择后启用 Kernel',
        panelTitle: '选择工作区',
        panelDescription: '为当前 ChatGPT 对话绑定 VelarOS Kernel 能力。',
        loading: '正在读取工作区…',
        disconnected: 'VelarOS Kernel 尚未连接',
        retry: '重试',
        none: '不使用 VelarOS',
        noneDescription: '保持 ChatGPT 原生对话',
        addProject: '绑定项目文件夹',
        addProjectDescription: '选择本地文件夹并绑定到当前对话',
        system: '系统能力',
        project: '项目能力',
        browser: '浏览器能力',
        selected: '已选择',
        running: 'Kernel 正在执行',
        completed: '执行完成',
        failed: '执行失败',
        tool: '工具',
        connectionFailed: '连接失败',
        processed: '已处理',
        processing: '处理中',
      }
    : {
        menuTitle: 'VelarOS workspace',
        menuEmpty: 'Select to enable Kernel',
        panelTitle: 'Choose a workspace',
        panelDescription: 'Bind VelarOS Kernel capabilities to this ChatGPT conversation.',
        loading: 'Loading workspaces…',
        disconnected: 'VelarOS Kernel is not connected',
        retry: 'Retry',
        none: 'Do not use VelarOS',
        noneDescription: 'Keep this as a native ChatGPT conversation',
        addProject: 'Bind project folder',
        addProjectDescription: 'Choose a local folder for this conversation',
        system: 'System capabilities',
        project: 'Project capabilities',
        browser: 'Browser capabilities',
        selected: 'Selected',
        running: 'Kernel is running',
        completed: 'Completed',
        failed: 'Failed',
        tool: 'Tool',
        connectionFailed: 'Connection failed',
        processed: 'Processed',
        processing: 'Processing',
      }

  function currentConversationKey() {
    const match = /^\/c\/([^/?#]+)/u.exec(location.pathname)
    return match?.[1] ? `conversation:${match[1]}` : 'draft'
  }

  function selectedBindingId(conversationKey = currentConversationKey()) {
    return (
      bindings[conversationKey] || (conversationKey !== 'draft' && pendingDraftBindingId) || null
    )
  }

  function postWorkspaceSelection(conversationKey, workspaceBindingId) {
    window.postMessage(
      {
        channel: CHANNEL,
        direction: 'extension-to-main',
        type: 'provider_workspace_selection',
        conversationKey,
        workspaceBindingId,
      },
      location.origin
    )
  }

  function syncRouteSelection(force = false) {
    if (!bindingsLoaded) return
    const conversationKey = currentConversationKey()
    const workspaceBindingId = selectedBindingId(conversationKey)
    if (!force && conversationKey === lastSyncedRoute && workspaceBindingId === lastSyncedBindingId)
      return
    lastSyncedRoute = conversationKey
    lastSyncedBindingId = workspaceBindingId
    postWorkspaceSelection(conversationKey, workspaceBindingId)
  }

  async function loadBindings() {
    try {
      const stored = await chrome.storage.local.get(STORAGE_KEY)
      const raw = stored?.[STORAGE_KEY]
      if (raw?.version === 1 && raw.bindings && typeof raw.bindings === 'object')
        for (const [key, value] of Object.entries(raw.bindings))
          if (typeof value === 'string' && value) bindings[key] = value
    } finally {
      bindingsLoaded = true
      syncRouteSelection(true)
      queuePresentationSync()
    }
  }

  async function saveBindings() {
    await chrome.storage.local.set({
      [STORAGE_KEY]: {
        version: 1,
        bindings: { ...bindings },
      },
    })
  }

  async function setWorkspaceBinding(workspaceBindingId) {
    const conversationKey = currentConversationKey()
    if (workspaceBindingId) bindings[conversationKey] = workspaceBindingId
    else delete bindings[conversationKey]
    pendingDraftBindingId = conversationKey === 'draft' ? workspaceBindingId : null
    await saveBindings()
    syncRouteSelection(true)
    closeSelector()
    queuePresentationSync()
  }

  async function persistBoundConversation(providerConversationId, workspaceBindingId) {
    const conversationId = String(providerConversationId || '').trim()
    const selectedId = String(workspaceBindingId || '').trim()
    if (!conversationId || !selectedId) return
    bindings[`conversation:${conversationId}`] = selectedId
    if (bindings.draft === selectedId) delete bindings.draft
    pendingDraftBindingId = null
    await saveBindings()
    syncRouteSelection(true)
    queuePresentationSync()
  }

  function handleUiEvent(payload) {
    if (payload?.type === 'workspace.bound') {
      void persistBoundConversation(payload.providerConversationId, payload.workspaceBindingId)
      return
    }
    const call = payload?.call
    const result = payload?.result
    if (payload?.type === 'tool.started' && call) {
      toolStates.set(call.toolCallId, { call, state: 'running', detail: copy.running })
      queuePresentationSync()
      return
    }
    if (payload?.type === 'tool.progress') {
      const id = String(payload.toolCallId || payload.correlationId || 'progress')
      toolStates.set(id, {
        ...(toolStates.get(id) || {}),
        state: 'running',
        detail: String(payload.text || copy.running),
      })
      queuePresentationSync()
      return
    }
    if (payload?.type === 'tool.completed' && result) {
      const failed = result.status !== 'success'
      toolStates.set(result.toolCallId, {
        ...(toolStates.get(result.toolCallId) || {}),
        result,
        state: failed ? 'error' : 'completed',
        detail: failed ? result.error || copy.failed : copy.completed,
      })
      queuePresentationSync()
      return
    }
    if (payload?.type === 'tool.error') {
      const running = [...toolStates.entries()].find(([, value]) => value.state === 'running')
      if (running)
        toolStates.set(running[0], {
          ...running[1],
          state: 'error',
          detail: String(payload.error || copy.connectionFailed),
        })
      queuePresentationSync()
    }
  }

  async function applyWorkspaceCatalog(nextCatalog) {
    catalog = nextCatalog || { revision: '', workspaces: [] }
    // Reading the catalog also installs the MAIN-world adapter in this exact tab.
    // Replay the persisted selection now: an earlier post may have happened while
    // only the isolated UI script existed and would otherwise be lost forever.
    syncRouteSelection(true)
    const ids = new Set((catalog.workspaces || []).map((workspace) => workspace.id))
    const conversationKey = currentConversationKey()
    const current = bindings[conversationKey]
    if (current && !ids.has(current)) {
      delete bindings[conversationKey]
      if (pendingDraftBindingId === current) pendingDraftBindingId = null
      await saveBindings()
      syncRouteSelection(true)
    }
  }

  async function requestWorkspaceCatalog() {
    catalogLoading = true
    catalogError = null
    renderSelector()
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'velaros:v10:provider_surface_request',
        requestId: crypto.randomUUID(),
        eventType: 'provider_workspace_catalog',
        payload: {},
      })
      if (!response?.ok) throw new Error(response?.error || copy.disconnected)
      await applyWorkspaceCatalog(response.catalog)
    } catch (error) {
      catalog = null
      catalogError = error?.message || String(error)
    } finally {
      catalogLoading = false
      renderSelector()
      queuePresentationSync()
    }
  }

  async function pickProjectWorkspace() {
    catalogLoading = true
    catalogError = null
    renderSelector()
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'velaros:v10:provider_surface_request',
        requestId: crypto.randomUUID(),
        eventType: 'provider_project_workspace_pick',
        payload: {},
      })
      if (!response?.ok) throw new Error(response?.error || copy.disconnected)
      await applyWorkspaceCatalog(response.catalog)
      if (response.selectedWorkspaceBindingId)
        await setWorkspaceBinding(String(response.selectedWorkspaceBindingId))
    } catch (error) {
      catalogError = error?.message || String(error)
    } finally {
      catalogLoading = false
      renderSelector()
      queuePresentationSync()
    }
  }

  function workspaceDescription(space) {
    if (space === 'project') return copy.project
    if (space === 'browser') return copy.browser
    return copy.system
  }

  function workspaceLabel(workspace) {
    if (workspace.space === 'system') return isChinese ? '系统' : 'System'
    return workspace.label
  }

  function ensureSelectorHost() {
    if (selectorHost?.isConnected) return selectorHost.shadowRoot
    selectorHost = document.createElement('div')
    selectorHost.id = 'velaros-workspace-selector'
    const root = selectorHost.attachShadow({ mode: 'open' })
    root.innerHTML = `
      <style>
        :host { all: initial; }
        #panel {
          position: fixed;
          z-index: 2147483647;
          box-sizing: border-box;
          display: none;
          width: min(320px, calc(100vw - 24px));
          max-height: min(440px, calc(100vh - 24px));
          overflow: auto;
          padding: 8px;
          color: #202123;
          background: #fff;
          border: 1px solid rgba(0, 0, 0, .12);
          border-radius: 16px;
          box-shadow: 0 14px 36px rgba(0, 0, 0, .16);
          font: 13px/1.4 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        #panel[data-open="true"] { display: block; }
        header { padding: 8px 10px 10px; }
        h2 { margin: 0; font-size: 14px; font-weight: 650; }
        p { margin: 4px 0 0; color: #6b6c70; font-size: 12px; }
        #options { display: grid; gap: 2px; }
        button {
          box-sizing: border-box;
          display: grid;
          width: 100%;
          grid-template-columns: minmax(0, 1fr) auto;
          gap: 10px;
          padding: 9px 10px;
          color: inherit;
          background: transparent;
          border: 0;
          border-radius: 10px;
          text-align: left;
          cursor: pointer;
        }
        button:hover, button:focus-visible { background: rgba(0, 0, 0, .06); outline: none; }
        button[disabled] { cursor: default; opacity: .58; }
        .label { display: block; overflow: hidden; font-weight: 560; text-overflow: ellipsis; white-space: nowrap; }
        .description { display: block; overflow: hidden; margin-top: 2px; color: #6b6c70; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
        .check { align-self: center; color: #16a06a; font-size: 12px; font-weight: 650; }
        .error { color: #b42318; white-space: normal; }
        @media (prefers-color-scheme: dark) {
          #panel { color: #f2f2f2; background: #2f2f2f; border-color: rgba(255, 255, 255, .14); }
          p, .description { color: #aaa; }
          button:hover, button:focus-visible { background: rgba(255, 255, 255, .08); }
        }
      </style>
      <section id="panel" role="dialog" aria-modal="false">
        <header><h2></h2><p></p></header>
        <div id="options"></div>
      </section>
    `
    document.documentElement.append(selectorHost)
    return root
  }

  function createSelectorOption({
    label,
    description,
    id,
    selected,
    disabled = false,
    onSelect = null,
  }) {
    const button = document.createElement('button')
    button.type = 'button'
    button.disabled = disabled
    button.innerHTML =
      '<span><span class="label"></span><span class="description"></span></span><span class="check"></span>'
    button.querySelector('.label').textContent = label
    const descriptionElement = button.querySelector('.description')
    descriptionElement.textContent = description || ''
    if (descriptionElement.textContent === catalogError) descriptionElement.classList.add('error')
    button.querySelector('.check').textContent = selected ? copy.selected : ''
    if (!disabled)
      button.addEventListener('click', () => void (onSelect ? onSelect() : setWorkspaceBinding(id)))
    return button
  }

  function positionSelector() {
    if (!selectorHost?.isConnected || !selectorAnchor?.isConnected) return
    const panel = selectorHost.shadowRoot.querySelector('#panel')
    if (panel.dataset.open !== 'true') return
    const anchor = selectorAnchor.getBoundingClientRect()
    const panelRect = panel.getBoundingClientRect()
    const gap = 8
    const preferredLeft = anchor.right + gap
    const left =
      preferredLeft + panelRect.width <= innerWidth - 12
        ? preferredLeft
        : Math.max(12, anchor.left - panelRect.width - gap)
    const top = Math.min(
      Math.max(12, anchor.top),
      Math.max(12, innerHeight - panelRect.height - 12)
    )
    panel.style.left = `${Math.round(left)}px`
    panel.style.top = `${Math.round(top)}px`
  }

  function renderSelector() {
    if (!selectorHost?.isConnected) return
    const root = selectorHost.shadowRoot
    root.querySelector('h2').textContent = copy.panelTitle
    root.querySelector('header p').textContent = copy.panelDescription
    const options = root.querySelector('#options')
    options.replaceChildren()
    const selectedId = selectedBindingId()

    if (catalogLoading) {
      options.append(
        createSelectorOption({
          label: copy.loading,
          description: '',
          id: null,
          selected: false,
          disabled: true,
        })
      )
    } else if (catalogError) {
      const retry = createSelectorOption({
        label: copy.disconnected,
        description: catalogError,
        id: null,
        selected: false,
        onSelect: requestWorkspaceCatalog,
      })
      retry.querySelector('.check').textContent = copy.retry
      options.append(retry)
    } else {
      options.append(
        createSelectorOption({
          label: copy.addProject,
          description: copy.addProjectDescription,
          id: null,
          selected: false,
          onSelect: pickProjectWorkspace,
        })
      )
      options.append(
        createSelectorOption({
          label: copy.none,
          description: copy.noneDescription,
          id: null,
          selected: !selectedId,
        })
      )
      for (const workspace of catalog?.workspaces || [])
        options.append(
          createSelectorOption({
            label: workspaceLabel(workspace),
            description: workspace.description || workspaceDescription(workspace.space),
            id: workspace.id,
            selected: workspace.id === selectedId,
          })
        )
    }
    requestAnimationFrame(positionSelector)
  }

  function openSelector(anchor) {
    const root = ensureSelectorHost()
    selectorAnchor = anchor
    root.querySelector('#panel').dataset.open = 'true'
    renderSelector()
    void requestWorkspaceCatalog()
  }

  function closeSelector() {
    if (!selectorHost?.isConnected) return
    selectorHost.shadowRoot.querySelector('#panel').dataset.open = 'false'
    selectorAnchor = null
  }

  function isVisible(element) {
    if (!(element instanceof HTMLElement)) return false
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  function updateComposerWorkspaceButton() {
    if (!composerButtonHost?.isConnected) return
    const button = composerButtonHost.shadowRoot.querySelector('button')
    const selectedId = selectedBindingId()
    const selectedWorkspace = (catalog?.workspaces || []).find(
      (workspace) => workspace.id === selectedId
    )
    const selectedLabel = selectedWorkspace ? workspaceLabel(selectedWorkspace) : null
    const ariaLabel = selectedLabel ? `${copy.menuTitle}: ${selectedLabel}` : copy.menuTitle
    button.dataset.active = selectedId ? 'true' : 'false'
    button.setAttribute('aria-label', ariaLabel)
    button.title = ariaLabel
    button.querySelector('.label').textContent = selectedLabel
      ? `${copy.menuTitle} · ${selectedLabel}`
      : copy.menuTitle
  }

  function ensureComposerWorkspaceButton() {
    const plus = document.querySelector('[data-testid="composer-plus-btn"], #composer-plus-btn')
    const leading = plus?.closest('[data-composer-transition-slot="leading"]')
    const composerGrid = leading?.parentElement
    const composerShell = composerGrid?.parentElement
    if (!isVisible(plus) || !leading || !composerShell) {
      composerButtonHost?.remove()
      composerButtonHost = null
      return
    }
    let host = document.querySelector(`[${COMPOSER_BUTTON_ATTRIBUTE}]`)
    if (!host) {
      host = document.createElement('span')
      host.setAttribute(COMPOSER_BUTTON_ATTRIBUTE, 'true')
      const root = host.attachShadow({ mode: 'open' })
      root.innerHTML = `
        <style>
          :host { all: initial; display: inline-flex; align-items: center; }
          button {
            box-sizing: border-box;
            display: inline-flex;
            max-width: 220px;
            height: 32px;
            align-items: center;
            padding: 0 10px;
            overflow: hidden;
            color: #5d5f63;
            background: transparent;
            border: 0;
            border-radius: 999px;
            cursor: pointer;
            font: 500 13px/1 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          }
          button:hover, button:focus-visible { color: #202123; background: rgba(0, 0, 0, .06); outline: none; }
          button:focus-visible { box-shadow: 0 0 0 2px rgba(47, 123, 246, .35); }
          button[data-active="true"] { color: #1967d2; background: rgba(47, 123, 246, .09); }
          .label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          @media (prefers-color-scheme: dark) {
            button { color: #aaa; }
            button:hover, button:focus-visible { color: #f2f2f2; background: rgba(255, 255, 255, .08); }
            button[data-active="true"] { color: #8ab4f8; background: rgba(138, 180, 248, .12); }
          }
          @media (max-width: 700px) { button { max-width: 104px; padding-inline: 8px; } }
        </style>
        <button type="button"><span class="label"></span></button>
      `
      root.querySelector('button').addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        openSelector(event.currentTarget)
      })
    }
    host.style.position = 'absolute'
    host.style.left = '8px'
    host.style.bottom = 'calc(100% + 8px)'
    host.style.zIndex = '2'
    host.style.display = 'inline-flex'
    host.style.alignItems = 'center'
    if (host.parentElement !== composerShell) composerShell.append(host)
    composerButtonHost = host
    updateComposerWorkspaceButton()
  }

  function parseProtocolEnvelope(raw, tagName) {
    const expression = new RegExp(
      `^\\s*<${tagName}\\b[^>]*>\\s*([\\s\\S]*?)\\s*<\\/${tagName}>`,
      'iu'
    )
    const match = expression.exec(String(raw || ''))
    if (!match?.[1]) return null
    try {
      return JSON.parse(match[1])
    } catch {
      return null
    }
  }

  function stripProtocol(raw) {
    return String(raw || '')
      .replace(/<velaros_tool_protocol\b[^>]*>[\s\S]*?<\/velaros_tool_protocol>/giu, '')
      .replace(/<velaros_tool_call\b[^>]*>[\s\S]*?<\/velaros_tool_call>/giu, '')
      .replace(/<velaros_tool_result\b[^>]*>[\s\S]*?<\/velaros_tool_result>/giu, '')
      .replace(/<velaros_contract_ack\b[^>]*\/?\s*>/giu, '')
      .replace(/\n{3,}/gu, '\n\n')
      .trim()
  }

  function messageNativeContainer(message) {
    return [...message.children].find((child) => !child.hasAttribute('data-velaros-inline-surface'))
  }

  function messageNativeText(message) {
    return messageNativeContainer(message)?.textContent || ''
  }

  function statusLabel(state) {
    if (state === 'completed') return copy.completed
    if (state === 'error') return copy.failed
    return copy.running
  }

  function toolTitle(name) {
    if (name === 'velaros_tool_schema') return isChinese ? '读取工具说明' : 'Load tool schema'
    if (name === 'velaros_tool_catalog') return isChinese ? '读取工具目录' : 'Load tool catalog'
    if (name === 'bash') return isChinese ? '执行系统命令' : 'Run system command'
    return name || copy.tool
  }

  function toolDetail(call, result, state) {
    if (state === 'error') return result?.error || copy.failed
    if (state !== 'completed') return copy.running
    const stdout = String(result?.output?.stdout || '').trim()
    if (stdout) return stdout.split(/\r?\n/u)[0]
    if (call?.toolName === 'velaros_tool_schema') {
      const names = Array.isArray(call.input?.names) ? call.input.names.join('、') : ''
      return names ? `${copy.completed} · ${names}` : copy.completed
    }
    return copy.completed
  }

  function toolReply(result) {
    if (!result) return ''
    if (result.status === 'success') return JSON.stringify(result.output ?? null, null, 2)
    return JSON.stringify(
      {
        error: result.error || copy.failed,
        output: result.output ?? null,
      },
      null,
      2
    )
  }

  function inlineSurface(message, kind) {
    let host = message.querySelector(':scope > [data-velaros-inline-surface]')
    if (!host) {
      host = document.createElement('div')
      host.setAttribute('data-velaros-inline-surface', kind)
      host.style.width = '100%'
      host.attachShadow({ mode: 'open' })
      message.append(host)
    }
    host.setAttribute('data-velaros-inline-surface', kind)
    return host
  }

  function renderPromptSurface(message, text) {
    const native = messageNativeContainer(message)
    if (!native || !text) return
    native.style.setProperty('display', 'none', 'important')
    const host = inlineSurface(message, 'prompt')
    const signature = `prompt:${text}`
    if (host.dataset.signature === signature) return
    host.dataset.signature = signature
    host.shadowRoot.innerHTML = `
      <style>
        :host { all: initial; display: block; width: 100%; }
        .row { display: flex; justify-content: flex-end; }
        .bubble { box-sizing: border-box; max-width: min(85%, 42rem); padding: 10px 14px; color: #202123; background: #f4f4f4; border-radius: 18px; white-space: pre-wrap; overflow-wrap: anywhere; font: 15px/1.55 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        @media (prefers-color-scheme: dark) { .bubble { color: #f2f2f2; background: #303030; } }
      </style>
      <div class="row"><div class="bubble"></div></div>
    `
    host.shadowRoot.querySelector('.bubble').textContent = text
  }

  function setGroupedToolTurnHidden(message, hidden) {
    const turn = message.closest('section[data-turn]')
    if (!turn) return
    if (hidden) {
      turn.dataset.velarosGroupedToolTurn = 'hidden'
      turn.style.setProperty('display', 'none', 'important')
    } else if (turn.dataset.velarosGroupedToolTurn === 'hidden') {
      delete turn.dataset.velarosGroupedToolTurn
      turn.style.removeProperty('display')
    }
  }

  function hideToolTurnActions(message) {
    const turn = message.closest('section[data-turn]')
    const copyButton = turn?.querySelector('[data-testid="copy-turn-action-button"]')
    const actions = copyButton?.closest('[role="group"]')
    if (!actions) return
    actions.style.setProperty('display', 'none', 'important')
    // ChatGPT reserves a 46px action slot even when the buttons themselves are hidden.
    // Tool turns are rendered by our activity disclosure, so collapse that empty slot too.
    const actionSlot = actions.parentElement
    if (actionSlot) actionSlot.style.setProperty('display', 'none', 'important')
  }

  function toolPresentation(call, result, eventState) {
    const state = result
      ? result.status === 'success'
        ? 'completed'
        : 'error'
      : eventState || 'running'
    return { call, result, state, detail: toolDetail(call, result, state) }
  }

  function createToolActivityItem(item) {
    const element = document.createElement('article')
    element.className = 'item'
    element.dataset.state = item.state
    element.innerHTML = `
      <div class="item-header">
        <span class="item-name"></span>
        <span class="item-status"><span class="status-icon" aria-hidden="true"></span><span class="status-label"></span></span>
      </div>
      <div class="detail"></div>
      <details class="input"><summary></summary><pre></pre></details>
      <details class="reply" hidden><summary></summary><pre></pre></details>
    `
    element.querySelector('.item-name').textContent = toolTitle(item.call.toolName)
    element.querySelector('.status-label').textContent = statusLabel(item.state)
    element.querySelector('.detail').textContent = item.detail
    element.querySelector('.input summary').textContent = isChinese ? '查看调用参数' : 'Show input'
    element.querySelector('.input pre').textContent = JSON.stringify(item.call.input || {}, null, 2)
    const reply = element.querySelector('.reply')
    reply.hidden = !item.result
    reply.querySelector('summary').textContent = isChinese ? '查看工具回复' : 'Show tool reply'
    reply.querySelector('pre').textContent = toolReply(item.result)
    return element
  }

  function renderToolActivityGroup(entries) {
    if (entries.length === 0) return
    const presentations = entries.map(({ call, result, eventState }) =>
      toolPresentation(call, result, eventState)
    )
    const allSettled = presentations.every((item) => item.state !== 'running')
    const first = entries[0]
    for (const [index, entry] of entries.entries()) {
      const native = messageNativeContainer(entry.message)
      if (native) native.style.setProperty('display', 'none', 'important')
      hideToolTurnActions(entry.message)
      setGroupedToolTurnHidden(entry.message, index > 0)
    }

    const host = inlineSurface(first.message, 'tool-activity')
    const signature = JSON.stringify(presentations)
    if (host.dataset.signature === signature) return
    const previousDisclosure = host.shadowRoot.querySelector('.activity')
    const wasOpen = previousDisclosure ? previousDisclosure.open : true
    const wasSettled = host.dataset.settled === 'true'
    const shouldOpen = previousDisclosure
      ? allSettled && !wasSettled
        ? false
        : wasOpen
      : !allSettled
    host.dataset.signature = signature
    host.dataset.settled = String(allSettled)
    host.shadowRoot.innerHTML = `
      <style>
        :host { all: initial; display: block; width: min(100%, 42rem); }
        .activity { color: #202123; font: 13px/1.45 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        .activity > summary { display: inline-flex; max-width: 100%; align-items: center; gap: 5px; padding: 2px 0; color: #777; cursor: pointer; font-size: 12px; font-weight: 500; list-style: none; }
        .activity > summary::-webkit-details-marker { display: none; }
        .group-spinner { box-sizing: border-box; display: none; width: 11px; height: 11px; border: 1.5px solid rgba(47,123,246,.25); border-top-color: #2f7bf6; border-radius: 50%; animation: spin .8s linear infinite; }
        .activity[data-settled="false"] .group-spinner { display: inline-block; }
        .chevron { display: inline-block; color: currentColor; font-size: 14px; line-height: 1; opacity: .68; transform: rotate(0deg); transition: transform 180ms ease; }
        .activity[open] .chevron { transform: rotate(90deg); }
        .items { display: grid; gap: 4px; margin-top: 6px; }
        .item { padding: 8px 10px; background: rgba(0,0,0,.035); border-radius: 10px; }
        .item-header { display: flex; min-width: 0; align-items: center; gap: 8px; }
        .item-name { min-width: 0; overflow: hidden; font-weight: 620; text-overflow: ellipsis; white-space: nowrap; }
        .item-status { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 5px; margin-left: auto; color: #777; font-size: 12px; }
        .status-icon { box-sizing: border-box; display: inline-grid; width: 13px; height: 13px; place-items: center; color: #2f7bf6; font-size: 14px; font-weight: 750; line-height: 1; }
        .item[data-state="running"] .status-icon { border: 1.6px solid rgba(47,123,246,.25); border-top-color: #2f7bf6; border-radius: 50%; animation: spin .8s linear infinite; }
        .item[data-state="completed"] .status-icon { color: #16a06a; }
        .item[data-state="completed"] .status-icon::before { content: "✓"; }
        .item[data-state="error"] .status-icon { color: #dc3030; }
        .item[data-state="error"] .status-icon::before { content: "×"; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .detail { margin-top: 4px; color: #777; white-space: pre-wrap; overflow-wrap: anywhere; }
        .item details { margin-top: 5px; color: #777; }
        .item details[hidden] { display: none; }
        .item summary { width: max-content; cursor: pointer; font-size: 12px; }
        pre { max-height: 180px; overflow: auto; margin: 7px 0 0; padding: 9px; background: rgba(0,0,0,.04); border-radius: 8px; white-space: pre-wrap; word-break: break-word; font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; }
        @media (prefers-color-scheme: dark) {
          .activity { color: #f2f2f2; }
          .activity > summary, .item-status, .detail, .item details { color: #aaa; }
          .item { background: rgba(255,255,255,.055); }
          pre { background: rgba(255,255,255,.06); }
        }
      </style>
      <details class="activity" data-settled="${allSettled}">
        <summary><span class="group-spinner" aria-hidden="true"></span><span class="group-label"></span><span class="chevron" aria-hidden="true">›</span></summary>
        <div class="items"></div>
      </details>
    `
    const disclosure = host.shadowRoot.querySelector('.activity')
    disclosure.open = shouldOpen
    host.shadowRoot.querySelector('.group-label').textContent = allSettled
      ? copy.processed
      : copy.processing
    const items = host.shadowRoot.querySelector('.items')
    items.append(...presentations.map(createToolActivityItem))
  }

  function hideToolResultTurn(message) {
    const turn = message.closest('section[data-turn]')
    if (!turn) return
    turn.dataset.velarosInternalTurn = 'true'
    turn.style.setProperty('display', 'none', 'important')
  }

  function hideContractAckText(message) {
    const native = messageNativeContainer(message)
    if (!native) return
    const walker = document.createTreeWalker(native, NodeFilter.SHOW_TEXT)
    const nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    for (const node of nodes) {
      const next = String(node.nodeValue || '').replace(
        /<velaros_contract_ack\b[^>]*\/?\s*>/giu,
        ''
      )
      if (next !== node.nodeValue) node.nodeValue = next
    }
  }

  function renderProtocolMessages() {
    document.querySelector('#velaros-kernel-surface')?.remove()
    const messages = [...document.querySelectorAll('[data-message-author-role]')]
    const results = new Map()
    for (const message of messages) {
      const result = parseProtocolEnvelope(messageNativeText(message), 'velaros_tool_result')
      if (result?.toolCallId) results.set(result.toolCallId, result)
    }

    let activityEntries = []
    const flushActivity = () => {
      if (activityEntries.length === 0) return
      renderToolActivityGroup(activityEntries)
      activityEntries = []
    }

    for (const message of messages) {
      const raw = messageNativeText(message)
      if (!/velaros_(?:tool|contract)/iu.test(raw)) {
        flushActivity()
        continue
      }
      // The contract prompt intentionally contains example tool-call/result tags.
      // Always classify the outer protocol block before inspecting executable envelopes.
      if (/^\s*<velaros_tool_protocol\b/iu.test(raw)) {
        flushActivity()
        renderPromptSurface(message, stripProtocol(raw))
        continue
      }
      const result = parseProtocolEnvelope(raw, 'velaros_tool_result')
      if (result?.toolCallId) {
        hideToolResultTurn(message)
        continue
      }
      const call = parseProtocolEnvelope(raw, 'velaros_tool_call')
      if (call?.toolCallId) {
        const state = toolStates.get(call.toolCallId)
        activityEntries.push({
          message,
          call,
          result: results.get(call.toolCallId) || state?.result,
          eventState: state?.state,
        })
        continue
      }
      flushActivity()
      hideContractAckText(message)
    }
    flushActivity()
  }

  function syncPresentation() {
    mutationQueued = false
    syncRouteSelection()
    ensureComposerWorkspaceButton()
    renderProtocolMessages()
    if (selectorAnchor) positionSelector()
  }

  function queuePresentationSync() {
    if (mutationQueued) return
    mutationQueued = true
    queueMicrotask(syncPresentation)
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return
    const message = event.data
    if (message?.channel !== CHANNEL || message.direction !== 'main-to-extension') return
    if (message.type === 'ready') syncRouteSelection(true)
    else if (message.type === 'provider_surface_ui') handleUiEvent(message.payload)
  })

  window.addEventListener('resize', positionSelector)
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!selectorHost?.isConnected || !selectorAnchor) return
      const path = event.composedPath()
      if (path.includes(selectorHost) || path.includes(selectorAnchor)) return
      closeSelector()
    },
    true
  )

  const observer = new MutationObserver(queuePresentationSync)
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  void loadBindings()
  queuePresentationSync()
})()
