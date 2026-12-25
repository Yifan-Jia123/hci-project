import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

// Run from frontend with node --test tests/graph-focus.mjs.
test('查看全图 restores the current series without requesting the global graph', async t => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/graph_full.json', import.meta.url), 'utf8'))
  const global = fixture.data ?? fixture
  const anchor = 'CHEBI:15383'
  const edgeGroups = global.edgeGroups.filter(g => [g.sourceCompoundId, g.targetCompoundId].includes(anchor)).slice(0, 2)
  const ids = new Set(edgeGroups.flatMap(g => [g.sourceCompoundId, g.targetCompoundId]))
  const unrelated = global.nodes.find(n => !ids.has(n.compoundId))
  ids.add(unrelated.compoundId)
  const local = { nodes: global.nodes.filter(n => ids.has(n.compoundId)), edges: [], edgeGroups }
  const browse = { nodes: global.nodes.filter(n => !ids.has(n.compoundId)).slice(0, 10), edges: [], edgeGroups: [] }
  const server = await createServer({ server: { host: '127.0.0.1', port: 5291 } })
  t.after(() => server.close())
  await server.listen()
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const requests = []
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    let data = { items: [], total: 0 }
    if (url.pathname.endsWith('/graph/map-scope')) {
      data = { graph: local, anchorIds: [anchor], kind: 'compound', shown: 1, total: 1, reactionCount: 2, enzymeIds: [] }
    } else if (url.pathname.endsWith('/graph')) {
      if (url.searchParams.has('limit_nodes')) data = browse
      else {
        requests.push(url)
        data = global
      }
    }
    await route.fulfill({ json: { success: true, data } })
  })

  const searchUrl = server.resolvedUrls.local[0] + '?q=' + encodeURIComponent('柠檬烯')
  await page.goto(searchUrl)
  const nodes = page.locator('.home-map-node')
  const all = page.getByRole('button', { name: '查看全图' })
  const only = page.getByRole('button', { name: '仅看关联' })
  await all.waitFor()
  const skip = page.getByText('跳过', { exact: true })
  if (await skip.isVisible()) await skip.click()
  assert.equal(await nodes.count(), local.nodes.length)
  const overview = page.locator('.atlas-overview')
  const searchOverview = await overview.boundingBox()
  await page.locator('.home-map-node.search-anchor .home-map-node-dot').press('Enter')
  const card = page.locator('.live-compound-popover')
  await card.waitFor()
  const panel = await card.boundingBox()
  const stage = await page.locator('.atlas-live-stage').boundingBox()
  assert.ok(Math.abs(stage.x + stage.width - panel.x - panel.width - stage.width * 0.12) < 2)
  assert.ok(Math.abs(panel.y - stage.y - stage.height * 0.30) < 2)
  assert.deepEqual(await overview.boundingBox(), searchOverview)
  await only.click()
  assert.equal(await nodes.count(), local.nodes.length - 1)
  await page.getByRole('button', { name: '突出关联' }).click()
  assert.equal(await page.locator('.home-map-node.is-distant').count(), 1)
  await all.click()
  assert.equal(await all.getAttribute('aria-pressed'), 'true')
  assert.equal(await nodes.count(), local.nodes.length)
  assert.equal(await page.locator('.home-map-node.is-distant').count(), 0)
  assert.equal(requests.length, 0)
  await page.locator('.home-scope-action.ghost').click()
  await all.waitFor({ state: 'hidden' })
  assert.equal(await nodes.count(), browse.nodes.length)
  assert.deepEqual(await overview.boundingBox(), searchOverview)
})
