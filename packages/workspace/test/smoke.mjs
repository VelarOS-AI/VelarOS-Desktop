import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createWorkspace, createAgentTools } from '../dist/index.js';

async function makeFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'velaros-workspace-'));
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'auth.ts'), `export function refreshToken(token: string) {\n  return token + ':old';\n}\n\nexport function loginUser(name: string) {\n  return name;\n}\n`);
  await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({ enabled: false, retry: { count: 1 } }, null, 2) + '\n');
  await fs.writeFile(path.join(root, 'README.md'), '# Fixture\n\nhello workspace\n');
  return root;
}

test('read/search/resolve/prepare/apply/validate/rollback', async () => {
  const root = await makeFixture();
  const workspace = await createWorkspace({ root });

  const read = await workspace.read({ path: 'src/auth.ts' });
  assert.match(read.content, /refreshToken/);
  assert.ok(read.snapshot.revision);

  const search = await workspace.search({ query: 'refreshToken', maxResults: 5 });
  assert.ok(search.hits.length >= 1);

  const resolved = await workspace.resolveTarget({ path: 'src/auth.ts', target: { symbol: { name: 'refreshToken', kind: 'function' } } });
  assert.equal(resolved.status, 'resolved');

  const tx = await workspace.prepareEdit({
    operations: [{
      targetId: resolved.target.targetId,
      operation: {
        type: 'replace_text',
        oldText: "return token + ':old';",
        newText: "return token + ':new';"
      }
    }]
  });
  assert.match(tx.diff, /:new/);

  const applied = await workspace.applyEdit({ transactionId: tx.transactionId });
  assert.equal(applied.status, 'applied');
  assert.match((await workspace.read({ path: 'src/auth.ts' })).content, /:new/);

  const validation = await workspace.validate({
    transactionId: tx.transactionId,
    postconditions: [
      { type: 'must_contain', value: ':new' },
      { type: 'changed_files_allowlist', value: ['src/auth.ts'] }
    ]
  });
  assert.equal(validation.ok, true);

  const rolled = await workspace.rollback({ transactionId: tx.transactionId });
  assert.equal(rolled.status, 'rolled_back');
  assert.match((await workspace.read({ path: 'src/auth.ts' })).content, /:old/);
});

test('json patch strategy', async () => {
  const root = await makeFixture();
  const workspace = await createWorkspace({ root });
  const target = await workspace.resolveTarget({ path: 'config.json', target: { lineHint: { startLine: 1, endLine: 1 } } });
  assert.equal(target.status, 'resolved');
  const tx = await workspace.prepareEdit({
    operations: [{
      targetId: target.target.targetId,
      operation: { type: 'json_patch', patches: [{ op: 'replace', path: '/enabled', value: true }] }
    }]
  });
  await workspace.applyEdit({ transactionId: tx.transactionId });
  const config = JSON.parse((await workspace.read({ path: 'config.json' })).content);
  assert.equal(config.enabled, true);
});

test('batch runner and agent tools', async () => {
  const root = await makeFixture();
  const workspace = await createWorkspace({ root });
  const tools = createAgentTools(workspace);
  assert.ok(tools.some((tool) => tool.name === 'velaros_workspace_prepare_edit'));

  const result = await workspace.runBatch({
    concurrency: 2,
    tasks: [
      { id: 'read', op: { kind: 'read', input: { path: 'src/auth.ts' } } },
      { id: 'search', op: { kind: 'search', input: { query: 'loginUser' } } },
      { id: 'symbols', dependsOn: ['read'], op: { kind: 'custom', run: () => workspace.listSymbols('src/auth.ts') } }
    ]
  });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 3);
});
