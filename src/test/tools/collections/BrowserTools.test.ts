import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserInspectPageOptions,
  BrowserTargetActionOptions,
} from '../../../shared/types'
import { browserTools } from '../../../main/tools/collections/BrowserTools'
import type { ToolContext } from '../../../main/tools/ToolTypes'

function createBrowserHarness(active = true): {
  ctx: ToolContext
  files: Map<string, string>
  targetActions: BrowserTargetActionOptions[]
  pageVisibilityEvents: string[]
} {
  const files = new Map<string, string>()
  const targetActions: BrowserTargetActionOptions[] = []
  const pageVisibilityEvents: string[] = []
  let isActive = active
  let isVisible = false
  let browserContext = active
    ? {
        url: 'https://example.com',
        workspaceRoot: '/tmp/browser-workspace',
      }
    : null

  const ctx: ToolContext = {
    abortSignal: new AbortController().signal,
    browser: {
      isActive: () => isActive,
      enterSite: async (url: string) => {
        isActive = true
        browserContext = {
          url,
          workspaceRoot: '/tmp/browser-workspace',
        }
        return browserContext
      },
      leaveSite: async () => {
        isActive = false
        isVisible = false
        browserContext = null
      },
      getContext: () => browserContext,
      showPage: async () => {
        isVisible = true
        pageVisibilityEvents.push('show')
        return {
          active: isActive,
          visible: isVisible,
          url: browserContext?.url ?? null,
          title: 'Example',
        }
      },
      hidePage: async () => {
        isVisible = false
        pageVisibilityEvents.push('hide')
        return {
          active: isActive,
          visible: isVisible,
          url: browserContext?.url ?? null,
          title: 'Example',
        }
      },
      inspectPage: async (options?: BrowserInspectPageOptions) => ({
        url: browserContext?.url ?? 'https://example.com',
        title: 'Example',
        metaDescription: null,
        text: `max:${options?.maxTextChars ?? 'default'}`,
        textTruncated: false,
        headings: [],
        links: [],
        actions: [
          {
            text: 'Sign in',
            role: 'button' as const,
            target: {
              css: 'button[data-testid="sign-in"]',
              role: 'button',
              text: 'Sign in',
              name: null,
              attributes: {
                'data-testid': 'sign-in',
              },
            },
          },
        ],
        formFields: [
          {
            label: 'Email',
            type: 'email',
            name: 'email',
            placeholder: 'Email',
            required: true,
            target: {
              css: 'input[name="email"]',
              role: 'textbox',
              text: 'Email',
              name: 'email',
              attributes: {
                name: 'email',
                type: 'email',
              },
            },
          },
          {
            label: 'Password',
            type: 'password',
            name: 'password',
            placeholder: 'Password',
            required: true,
            target: {
              css: 'input[name="password"]',
              role: 'textbox',
              text: 'Password',
              name: 'password',
              attributes: {
                name: 'password',
                type: 'password',
              },
            },
          },
          {
            label: 'Backup Email',
            type: 'email',
            name: 'email',
            placeholder: 'Backup Email',
            required: false,
            target: {
              css: 'input[data-testid="backup-email"]',
              role: 'textbox',
              text: 'Backup Email',
              name: 'email',
              attributes: {
                name: 'email',
                type: 'email',
                'data-testid': 'backup-email',
              },
            },
          },
          {
            label: 'Remember me',
            type: 'checkbox',
            name: 'remember',
            placeholder: null,
            required: false,
            target: {
              css: 'input[name="remember"]',
              role: 'checkbox',
              text: 'Remember me',
              name: 'remember',
              attributes: {
                name: 'remember',
                type: 'checkbox',
              },
            },
          },
          {
            label: 'Country',
            type: 'select',
            name: 'country',
            placeholder: null,
            required: false,
            target: {
              css: 'select[name="country"]',
              role: 'combobox',
              text: 'Country',
              name: 'country',
              attributes: {
                name: 'country',
              },
            },
          },
        ],
        capturedAt: 1,
      }),
      captureScreenshot: async (options?: BrowserCaptureScreenshotOptions) => ({
        url: 'https://example.com',
        path: `/tmp/browser-workspace/${options?.path ?? 'shot.png'}`,
        relativePath: options?.path ?? 'shot.png',
        width: options?.width ?? 1365,
        height: options?.height ?? 768,
        bytes: 12,
        capturedAt: 1,
      }),
      performTargetAction: async (options: BrowserTargetActionOptions) => {
        targetActions.push(options)
        const href = options.target.attributes.href
        if (options.action === 'click' && href) {
          browserContext = {
            url: href,
            workspaceRoot: '/tmp/browser-workspace-external',
          }
        }

        return {
          action: options.action,
          url: browserContext?.url ?? 'https://example.com',
          matched: true,
          selector: options.target.css,
          text: options.target.text,
          capturedAt: 1,
        }
      },
      listFiles: async (options?: { path?: string; limit?: number }) =>
        [...files.keys()]
          .filter((path) => {
            if (!options?.path || options.path === '.') {
              return true
            }

            return path === options.path || path.startsWith(`${options.path}/`)
          })
          .slice(0, options?.limit ?? 100)
          .map((path) => ({
            path: `/tmp/browser-workspace/${path}`,
            type: 'file' as const,
          })),
      readFile: async (
        path: string,
        _startLine?: number,
        _endLine?: number,
        maxChars?: number
      ) => ({
        path,
        content:
          files.get(path)?.slice(0, maxChars ?? Number.POSITIVE_INFINITY)
          ?? (() => {
            throw new Error(`missing file: ${path}`)
          })(),
        totalLines: 1,
        startLine: 1,
        endLine: 1,
        totalChars: 12,
        returnedChars: 12,
        truncated: false,
      }),
      writeFile: async (path: string, content: string, options?: { overwrite?: boolean }) => {
        const created = !files.has(path)
        if (!created && options?.overwrite !== true) {
          throw new Error(`file exists: ${path}`)
        }

        files.set(path, content)
        return {
          path: `/tmp/browser-workspace/${path}`,
          bytes: content.length,
          created,
        }
      },
    },
  } as never

  return {
    ctx,
    files,
    targetActions,
    pageVisibilityEvents,
  }
}

test('enter_browser_site opens a browser page session', async () => {
  const harness = createBrowserHarness(false)
  const result = await browserTools.enter_browser_site.execute(
    { url: 'https://example.com' },
    harness.ctx
  )

  assert.equal((result as { active: boolean }).active, true)
  assert.equal((result as { browserContext: { url: string } }).browserContext.url, 'https://example.com')
  assert.equal(
    (result as { workspaceManifest: { siteUrl: string; workspaceRoot: string } }).workspaceManifest.siteUrl,
    'https://example.com'
  )
  assert.equal(
    harness.files.has('manifest.json'),
    true
  )
})

test('browser page visibility tools show and hide the active page window', async () => {
  assert.equal(browserTools.browser_show_page.isAvailable?.(createBrowserHarness(false).ctx), false)
  assert.equal(browserTools.browser_hide_page.isAvailable?.(createBrowserHarness(false).ctx), false)

  const harness = createBrowserHarness(true)
  const showResult = await browserTools.browser_show_page.execute({}, harness.ctx)
  const hideResult = await browserTools.browser_hide_page.execute({}, harness.ctx)

  assert.equal((showResult as { visible: boolean }).visible, true)
  assert.equal((hideResult as { visible: boolean }).visible, false)
  assert.deepEqual(harness.pageVisibilityEvents, ['show', 'hide'])
})

test('browser_inspect_page requires an active browser session and forwards limits', async () => {
  assert.equal(browserTools.browser_inspect_page.isAvailable?.(createBrowserHarness(false).ctx), false)
  assert.equal(browserTools.browser_inspect_page.isAvailable?.(createBrowserHarness(true).ctx), true)

  const result = await browserTools.browser_inspect_page.execute(
    {
      maxTextChars: 42,
      includeHtml: true,
      maxHtmlChars: 100,
    },
    createBrowserHarness(true).ctx
  )

  assert.equal((result as { text: string }).text, 'max:42')
})

test('browser_capture_screenshot saves into the active browser workspace', async () => {
  const harness = createBrowserHarness(true)
  const result = await browserTools.browser_capture_screenshot.execute(
    {
      path: 'artifacts/home.png',
      width: 800,
      height: 600,
    },
    harness.ctx
  )

  assert.deepEqual(result, {
    url: 'https://example.com',
    path: '/tmp/browser-workspace/artifacts/home.png',
    relativePath: 'artifacts/home.png',
    width: 800,
    height: 600,
    bytes: 12,
    capturedAt: 1,
  })
})

test('browser file tools require bounded inputs and forward overwrite intent', async () => {
  const harness = createBrowserHarness(true)
  assert.equal(
    browserTools.browser_read_file.schema.safeParse({ path: 'snapshot.json' }).success,
    false
  )
  assert.equal(
    browserTools.browser_read_file.schema.safeParse({ path: 'snapshot.json', maxChars: 200 })
      .success,
    true
  )
  assert.equal(
    browserTools.browser_list_files.schema.safeParse({ recursive: true, limit: 20 }).success,
    false
  )
  assert.equal(
    browserTools.browser_list_files.schema.safeParse({
      recursive: true,
      maxDepth: 2,
      limit: 20,
    }).success,
    true
  )

  const result = await browserTools.browser_write_file.execute(
    {
      path: 'recipe.json',
      content: '{}',
      overwrite: true,
    },
    harness.ctx
  )

  assert.equal((result as { created: boolean }).created, true)
})

test('browser target action and recipe runner execute controlled page steps', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_perform_target_action.schema.safeParse({
      action: 'fill',
      target: {
        css: 'input[name="email"]',
      },
    }).success,
    false
  )

  const directAction = await browserTools.browser_perform_target_action.execute(
    {
      action: 'click',
      target: {
        css: 'button[data-testid="sign-in"]',
        role: 'button',
        text: 'Sign in',
        name: null,
        attributes: {
          'data-testid': 'sign-in',
        },
      },
    },
    harness.ctx
  )
  await browserTools.browser_generate_recipe_skeleton.execute(
    {
      maxTextChars: 120,
    },
    harness.ctx
  )
  await assert.rejects(
    browserTools.browser_run_recipe_skeleton.execute(
      {
        path: 'pages/example.json',
      },
      harness.ctx
    ),
    /recipes\/ 目录下的 JSON 文件/
  )
  const dryRun = await browserTools.browser_run_recipe_skeleton.execute(
    {
      path: 'recipes/example-skeleton.json',
      dryRun: true,
      inputs: {
        email: 'person@example.com',
      },
    },
    harness.ctx
  )
  const recipePreview = await browserTools.browser_read_recipe_skeleton.execute(
    {
      path: 'recipes/example-skeleton.json',
      inputs: {
        email: 'person@example.com',
      },
    },
    harness.ctx
  )

  assert.equal((directAction as { matched: boolean }).matched, true)
  assert.equal((dryRun as { dryRun: boolean }).dryRun, true)
  assert.equal((dryRun as { readyStepCount: number }).readyStepCount, 2)
  assert.equal((dryRun as { missingInputCount: number }).missingInputCount, 1)
  assert.deepEqual(
    (dryRun as { missingInputs: Array<{ name: string; stepId: string }> }).missingInputs,
    [
      {
        stepId: 'fill-field-password',
        name: 'password',
        label: 'Password',
        type: 'password',
        required: true,
      },
    ]
  )
  assert.equal(
    (recipePreview as { summary: { missingInputCount: number } }).summary.missingInputCount,
    1
  )
  assert.deepEqual(
    (recipePreview as { summary: { requiredInputNames: string[] } }).summary.requiredInputNames,
    ['email', 'password']
  )
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click']
  )
  await assert.rejects(
    browserTools.browser_run_recipe_skeleton.execute(
      {
        path: 'recipes/example-skeleton.json',
        inputs: {
          email: 'person@example.com',
        },
      },
      harness.ctx
    ),
    /recipe 输入缺失：password/
  )
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click']
  )
  const recipeRun = await browserTools.browser_run_recipe_skeleton.execute(
    {
      path: 'recipes/example-skeleton.json',
      inputs: {
        email: 'person@example.com',
        password: 'secret-pass',
        remember: 'true',
        country: 'Canada',
      },
    },
    harness.ctx
  )

  assert.equal((recipeRun as { executedStepCount: number }).executedStepCount, 5)
  assert.deepEqual(
    (recipeRun as { requiredInputNames: string[] }).requiredInputNames,
    ['email', 'password']
  )
  assert.deepEqual(
    (recipeRun as { optionalInputNames: string[] }).optionalInputNames,
    ['email_2', 'remember', 'country']
  )
  assert.deepEqual((recipeRun as { unusedInputNames: string[] }).unusedInputNames, [])
  assert.equal(
    (recipeRun as { runArtifact: { kind: string; relativePath: string } }).runArtifact.kind,
    'run'
  )
  const runArtifactPath = (recipeRun as {
    runArtifact: { relativePath: string }
  }).runArtifact.relativePath
  assert.equal(
    runArtifactPath.startsWith('runs/'),
    true
  )
  assert.equal([...harness.files.keys()].some((path) => path.startsWith('runs/')), true)
  const runRecord = JSON.parse(harness.files.get(runArtifactPath) ?? '{}') as {
    snapshotArtifacts: {
      before: { relativePath: string } | null
      after: { relativePath: string } | null
    }
    snapshotSaveSkippedReason: string | null
    stepResults: Array<{ status: string }>
  }
  assert.equal(runRecord.snapshotArtifacts.before?.relativePath.startsWith('pages/'), true)
  assert.equal(runRecord.snapshotArtifacts.after?.relativePath.startsWith('pages/'), true)
  assert.equal(runRecord.snapshotSaveSkippedReason, null)
  assert.deepEqual(
    runRecord.stepResults.map((step) => step.status),
    ['executed', 'executed', 'skipped', 'executed', 'executed', 'executed']
  )
  const readRun = await browserTools.browser_read_recipe_run.execute(
    {
      path: runArtifactPath,
    },
    harness.ctx
  )
  assert.equal(
    (readRun as { summary: { recipePath: string } }).summary.recipePath,
    'recipes/example-skeleton.json'
  )
  assert.equal(
    (readRun as { summary: { executedStepCount: number } }).summary.executedStepCount,
    5
  )
  const actionCountBeforeRerun = harness.targetActions.length
  const rerunDryRun = await browserTools.browser_rerun_recipe_from_run.execute(
    {
      path: runArtifactPath,
      dryRun: true,
      inputs: {
        email: 'person@example.com',
        password: 'secret-pass',
        email_2: 'backup@example.com',
        remember: 'true',
        country: 'Canada',
      },
    },
    harness.ctx
  )
  assert.equal((rerunDryRun as { dryRun: boolean }).dryRun, true)
  assert.equal((rerunDryRun as { readyStepCount: number }).readyStepCount, 6)
  assert.equal(harness.targetActions.length, actionCountBeforeRerun)
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click', 'fill', 'fill', 'fill', 'fill', 'click']
  )
  assert.equal(harness.targetActions[1].value, 'person@example.com')
  assert.equal(harness.targetActions[1].target.css, 'input[name="email"]')
  assert.equal(harness.targetActions[2].value, 'secret-pass')
  assert.equal(harness.targetActions[2].target.css, 'input[name="password"]')
  assert.equal(harness.targetActions[3].value, 'true')
  assert.equal(harness.targetActions[3].target.role, 'checkbox')
  assert.equal(harness.targetActions[4].value, 'Canada')
  assert.equal(harness.targetActions[4].target.role, 'combobox')
  assert.equal(harness.targetActions[5].target.css, 'button[data-testid="sign-in"]')
})

test('browser recipe runner skips run artifact when execution switches site origin', async () => {
  const harness = createBrowserHarness(true)
  harness.files.set(
    'recipes/external-link.json',
    `${JSON.stringify({
      version: 1,
      url: 'https://example.com',
      title: 'Example',
      summary: 'External link recipe',
      sourceSnapshotPath: null,
      sectionHeadings: [],
      primaryLinks: [],
      suggestedSteps: [
        {
          id: 'follow-external',
          kind: 'follow_link',
          title: 'Follow external link',
          href: 'https://external.example/path',
          text: 'External',
          target: {
            css: 'a[href="https://external.example/path"]',
            role: 'link',
            text: 'External',
            name: null,
            attributes: {
              href: 'https://external.example/path',
            },
          },
          instruction: 'Follow external link.',
        },
      ],
      generatedAt: 1,
    }, null, 2)}\n`
  )

  const result = await browserTools.browser_run_recipe_skeleton.execute(
    {
      path: 'recipes/external-link.json',
    },
    harness.ctx
  )

  assert.equal((result as { executedStepCount: number }).executedStepCount, 1)
  assert.equal((result as { runArtifact: null }).runArtifact, null)
  assert.equal(
    (result as { runSaveSkippedReason: string }).runSaveSkippedReason,
    'recipe 执行后已切换到不同网站，未把运行记录写入新的站点工区。'
  )
  assert.equal([...harness.files.keys()].some((path) => path.startsWith('runs/')), false)
})

test('browser recipe tools reject saved artifacts from another site origin', async () => {
  const harness = createBrowserHarness(true)
  harness.files.set(
    'pages/foreign.json',
    `${JSON.stringify({
      url: 'https://foreign.example/login',
      title: 'Foreign',
      metaDescription: null,
      text: '',
      textTruncated: false,
      headings: [],
      links: [],
      actions: [],
      formFields: [],
      capturedAt: 1,
    })}\n`
  )
  harness.files.set(
    'recipes/foreign.json',
    `${JSON.stringify({
      version: 1,
      url: 'https://foreign.example/login',
      title: 'Foreign',
      summary: 'Foreign recipe',
      sourceSnapshotPath: 'pages/foreign.json',
      sectionHeadings: [],
      primaryLinks: [],
      inputs: [],
      suggestedSteps: [
        {
          id: 'click-foreign',
          kind: 'click_action',
          title: 'Click foreign',
          text: 'Continue',
          target: {
            css: 'button',
            role: 'button',
            text: 'Continue',
            name: null,
            attributes: {},
          },
          instruction: 'Click foreign button.',
        },
      ],
      generatedAt: 1,
    })}\n`
  )

  await assert.rejects(
    browserTools.browser_generate_recipe_skeleton_from_snapshot.execute(
      {
        path: 'pages/foreign.json',
      },
      harness.ctx
    ),
    /页面快照 不属于当前网站/
  )
  await assert.rejects(
    browserTools.browser_run_recipe_skeleton.execute(
      {
        path: 'recipes/foreign.json',
      },
      harness.ctx
    ),
    /recipe 不属于当前网站/
  )
  assert.deepEqual(harness.targetActions, [])
})

test('browser artifact tools save structured page and recipe outputs into standard directories', async () => {
  const harness = createBrowserHarness(true)

  const pageSnapshot = await browserTools.browser_save_page_snapshot.execute(
    {
      includeHtml: true,
    },
    harness.ctx
  )
  const recipeArtifact = await browserTools.browser_write_artifact.execute(
    {
      kind: 'recipe',
      format: 'json',
      name: 'login-flow',
      content: '{"steps":[]}',
    },
    harness.ctx
  )
  const generatedSkeleton = await browserTools.browser_generate_recipe_skeleton.execute(
    {
      maxTextChars: 120,
    },
    harness.ctx
  )
  const regeneratedSkeleton = await browserTools.browser_generate_recipe_skeleton_from_snapshot.execute(
    {
      path: 'pages/example.json',
      name: 'from-snapshot',
    },
    harness.ctx
  )
  const artifacts = await browserTools.browser_list_artifacts.execute(
    {
      limit: 20,
    },
    harness.ctx
  )
  const manifest = await browserTools.get_browser_workspace_manifest.execute({}, harness.ctx)

  assert.equal(
    (pageSnapshot as { artifact: { relativePath: string } }).artifact.relativePath,
    'pages/example.json'
  )
  assert.equal(
    (recipeArtifact as { relativePath: string }).relativePath,
    'recipes/login-flow.json'
  )
  assert.equal(
    (generatedSkeleton as { artifact: { relativePath: string } }).artifact.relativePath,
    'recipes/example-skeleton.json'
  )
  assert.equal(
    (generatedSkeleton as { sourceSnapshot: { artifact: { relativePath: string } } }).sourceSnapshot.artifact.relativePath,
    'pages/example.json'
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { sourceSnapshotPath: string | null } }).skeleton.sourceSnapshotPath,
    'pages/example.json'
  )
  assert.equal(
    (regeneratedSkeleton as { artifact: { relativePath: string } }).artifact.relativePath,
    'recipes/from-snapshot.json'
  )
  assert.equal(
    (regeneratedSkeleton as { skeleton: { sourceSnapshotPath: string | null } }).skeleton.sourceSnapshotPath,
    'pages/example.json'
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { suggestedSteps: Array<{ id: string }>; summary: string } }).skeleton.summary.includes('主要动作 1 个'),
    true
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { suggestedSteps: Array<{ id: string }> } }).skeleton.suggestedSteps.some((step) => step.id === 'click-primary-action'),
    true
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { suggestedSteps: Array<{ id: string }> } }).skeleton.suggestedSteps.some((step) => step.id === 'fill-primary-field'),
    true
  )
  const suggestedSteps = (generatedSkeleton as {
    skeleton: {
      inputs: Array<{ name: string; label: string; type: string; required: boolean }>
      suggestedSteps: Array<{
        id: string
        kind: string
        target?: { css: string | null } | null
        input?: { name: string; label: string; type: string; required: boolean }
      }>
    }
  }).skeleton.suggestedSteps
  const skeletonInputs = (generatedSkeleton as {
    skeleton: {
      inputs: Array<{ name: string; label: string; type: string; required: boolean }>
    }
  }).skeleton.inputs
  const clickStep = suggestedSteps.find((step) => step.id === 'click-primary-action')
  const fillStep = suggestedSteps.find((step) => step.id === 'fill-primary-field')
  const passwordStep = suggestedSteps.find((step) => step.id === 'fill-field-password')
  const backupEmailStep = suggestedSteps.find((step) => step.id === 'fill-field-email-2')
  assert.deepEqual(skeletonInputs, [
    {
      name: 'email',
      label: 'Email',
      type: 'email',
      required: true,
    },
    {
      name: 'password',
      label: 'Password',
      type: 'password',
      required: true,
    },
    {
      name: 'email_2',
      label: 'Backup Email',
      type: 'email',
      required: false,
    },
    {
      name: 'remember',
      label: 'Remember me',
      type: 'checkbox',
      required: false,
    },
    {
      name: 'country',
      label: 'Country',
      type: 'select',
      required: false,
    },
  ])
  assert.equal(clickStep?.kind, 'click_action')
  assert.equal(clickStep?.target?.css, 'button[data-testid="sign-in"]')
  assert.equal(fillStep?.kind, 'fill_field')
  assert.deepEqual(fillStep?.input, {
    name: 'email',
    label: 'Email',
    type: 'email',
    required: true,
  })
  assert.equal(fillStep?.target?.css, 'input[name="email"]')
  assert.deepEqual(passwordStep?.input, {
    name: 'password',
    label: 'Password',
    type: 'password',
    required: true,
  })
  assert.equal(passwordStep?.target?.css, 'input[name="password"]')
  assert.deepEqual(backupEmailStep?.input, {
    name: 'email_2',
    label: 'Backup Email',
    type: 'email',
    required: false,
  })
  assert.equal(backupEmailStep?.target?.css, 'input[data-testid="backup-email"]')
  assert.equal(
    (manifest as { directories: { page: string; recipe: string } }).directories.page,
    'pages'
  )
  assert.equal(
    (manifest as { directories: { page: string; recipe: string } }).directories.recipe,
    'recipes'
  )
  assert.deepEqual(
    (artifacts as Array<{ path: string }>).map((entry) => entry.path).sort(),
    [
      '/tmp/browser-workspace/pages/example.json',
      '/tmp/browser-workspace/recipes/example-skeleton.json',
      '/tmp/browser-workspace/recipes/from-snapshot.json',
      '/tmp/browser-workspace/recipes/login-flow.json',
    ]
  )
})
