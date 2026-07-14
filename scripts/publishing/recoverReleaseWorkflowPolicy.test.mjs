// 用途：锁定自托管发布恢复工作流只能复用既有产物，且继续遵守手动确认和 secret 边界。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

test('release recovery is manual, self-hosted, pinned, and publish-only', async () => {
  const workflow = await readFile(
    resolve(repoRoot, '.github/workflows/recover-release.yml'),
    'utf8'
  )

  assert.match(workflow, /^on:\n {2}workflow_dispatch:/mu)
  assert.doesNotMatch(workflow, /^ {2}(?:push|pull_request|schedule):/mu)
  assert.match(
    workflow,
    /if: \$\{\{ inputs\.confirm_publish && github\.ref == 'refs\/heads\/main' \}\}/u
  )
  assert.match(workflow, /(?:\n {6}- (?:self-hosted|macOS|ARM64|velaros-release)){4}/u)
  assert.match(workflow, /environment: release-candidates/u)
  assert.match(workflow, /timeout-minutes: 180/u)
  assert.match(workflow, /run-id: \$\{\{ inputs\.source_run_id \}\}/u)
  assert.match(workflow, /\.cache\/velaros-release-recovery\/\$SOURCE_RUN_ID/u)
  assert.match(workflow, /git merge-base --is-ancestor "\$SOURCE_COMMIT" HEAD/u)
  assert.match(workflow, /name: velaros-plugins-darwin-arm64/u)
  assert.match(workflow, /name: velaros-plugins-linux-x64/u)
  assert.match(workflow, /name: velaros-plugins-win32-x64/u)
  assert.match(workflow, /pattern: velaros-plugin-candidate-\*/u)
  assert.match(workflow, /layout=\$\{independent \? 'independent' : 'legacy'\}/u)
  assert.match(workflow, /mergePluginManifests\.mjs/u)
  assert.match(workflow, /if: steps\.recovery_cache\.outputs\.installers_hit != 'true'/u)
  assert.match(workflow, /if: steps\.recovery_cache\.outputs\.plugins_hit != 'true'/u)
  assert.match(workflow, /--source-commit "\$SOURCE_COMMIT"/u)
  assert.match(workflow, /--platform "\$platform_key"/u)
  assert.match(workflow, /--plugin-id "\$plugin_id"/u)
  assert.doesNotMatch(workflow, /package:(?:mac|win|linux)|electron-builder|buildResourcePlugins/u)
  assert.doesNotMatch(workflow, /CSC_LINK|APPLE_APP_SPECIFIC_PASSWORD/u)

  const actionReferences = [...workflow.matchAll(/uses:\s+([^\s#]+)(?:\s+#\s*(v\d+))?/gu)]
  assert.ok(actionReferences.length > 0)
  for (const [, reference, versionComment] of actionReferences) {
    assert.match(reference, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[a-f0-9]{40}$/u)
    assert.match(versionComment ?? '', /^v\d+$/u)
  }

  const publisherSteps = workflow.slice(workflow.indexOf('      - name: Publish immutable'))
  assert.match(publisherSteps, /VELAROS_RELEASE_REPO_TOKEN/u)
  assert.match(publisherSteps, /VELAROS_RELEASE_INGEST_TOKEN/u)
  assert.match(publisherSteps, /VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY/u)
  assert.doesNotMatch(
    workflow.slice(0, workflow.indexOf('      - name: Publish immutable')),
    /VELAROS_RELEASE_REPO_TOKEN|VELAROS_RELEASE_INGEST_TOKEN|VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY/u
  )
})
