const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { mkdtemp, rm, writeFile } = require('node:fs/promises')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { promisify } = require('node:util')

// Run after npm run build. Only the commit endpoint is simulated.
async function run(t, patch, search = false) {
  const cwd = await mkdtemp(join(tmpdir(), 'version-check-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const sha = 'a'.repeat(40)
  const message = search ? 'publish' : 'v1.2.3'
  await writeFile(join(cwd, 'package.json'), '{"version":"1.2.3"}')
  await writeFile(
    join(cwd, 'event.json'),
    JSON.stringify({ commits: [{ id: sha, message }] })
  )
  const server = createServer((req, res) => {
    assert.equal(req.url, '/repos/example/repo/commits/' + sha)
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({ sha, files: [{ filename: 'package.json', patch }] })
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [require.resolve('../lib/index.js')],
    {
      cwd,
      env: {
        GITHUB_WORKSPACE: '.',
        GITHUB_EVENT_PATH: 'event.json',
        GITHUB_REPOSITORY: 'example/repo',
        'INPUT_GITHUB-API-URL': 'http://127.0.0.1:' + server.address().port,
        'INPUT_DIFF-SEARCH': String(search)
      }
    }
  )
  return stdout
}

test('reports the new version line in the matched commit across hunks', async (t) => {
  const out = await run(
    t,
    '@@ -1 +1,2 @@\n {\n+  "name": "app",\n@@ -7,2 +8,2 @@\n\n-  "version": "1.2.2"\n+  "version": "1.2.3"'
  )
  assert.match(out, /changed: true/)
  assert.match(out, /type: patch/)
  assert.match(out, /version-line: 9/)
})

test('also locates the version in fallback diff search', async (t) => {
  const out = await run(t, '@@ -0,0 +1,2 @@\n+{\n+  "version": "1.2.3"', true)
  assert.match(out, /version-line: 2/)
})

test('an unavailable patch does not fail the action or invent a location', async (t) => {
  const out = await run(t, undefined)
  assert.match(out, /changed: false/)
  assert.doesNotMatch(out, /version-line:/)
})

test('does not guess a coordinate when more than one version was added', async (t) => {
  const out = await run(
    t,
    '@@ -0,0 +1,2 @@\n+    "version": "0.2.0"\n+  "version": "1.2.3"'
  )
  assert.doesNotMatch(out, /version-line:/)
})
