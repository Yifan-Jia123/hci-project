import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

// Run from frontend with node --test tests/graph-focus.mjs.
test('柠檬烯 → 全节点图 loads beyond both the search result and the browse snapshot', async t => {
  const fixture = JSON.parse(await readFile(new URL('../../graph_full.json', import.meta.url), 'utf8'))
  const global = fixture.data ?? fixture
  const anchor = 'CHEBI:15383'
  const edgeGroups = global.edgeGroups.filter(g => [g.sourceCompoundId, g.targetCompoundId].includes(anchor)).slice(0, 2)
  const ids = new Set(edgeGroups.flatMap(g => [g.sourceCompoundId, g.targetCompoundId]))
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
  let release
  const delayed = new Promise(resolve => { release = resolve })
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    let data = { items: [], total: 0 }
    if (url.pathname.endsWith('/graph/map-scope')) {
      data = { graph: local, anchorIds: [anchor], kind: 'compound', shown: 1, total: 1, reactionCount: 2, enzymeIds: [] }
    } else if (url.pathname.endsWith('/graph')) {
      if (url.searchParams.has('limit_nodes')) data = browse
      else {
        requests.push(url)
        if (requests.length === 1) return route.fulfill({ status: 503 })
        if (requests.length === 2) await delayed
        data = global
      }
    }
    await route.fulfill({ json: { success: true, data } })
  })

  const searchUrl = server.resolvedUrls.local[0] + '?q=' + encodeURIComponent('柠檬烯')
  await page.goto(searchUrl)
  const nodes = page.locator('.home-map-node')
  const all = page.getByRole('button', { name: '在全节点图上查看' })
  const only = page.getByRole('button', { name: '仅看关联' })
  await all.waitFor()
  const skip = page.getByText('跳过', { exact: true })
  if (await skip.isVisible()) await skip.click()
  assert.equal(await nodes.count(), local.nodes.length)
  await all.click()
  await page.getByText(/全图加载失败/).waitFor()
  assert.equal(await nodes.count(), local.nodes.length)
  assert.equal(await all.getAttribute('aria-pressed'), 'false')

  // A response that arrives after clearing the search must not replace the browse graph.
  await all.click()
  await page.getByText('正在加载全节点图…').waitFor()
  await page.locator('.home-scope-action.ghost').click()
  await all.waitFor({ state: 'hidden' })
  const done = page.waitForResponse(response => response.url().includes('selection_mode=global'))
  release()
  await (await done).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await nodes.count(), browse.nodes.length)
  await page.goto(searchUrl)
  await all.waitFor()
  await page.locator('.home-map-node.search-anchor .home-map-node-dot').press('Enter')
  async function checkFullView() {
    await page.getByText('150%', { exact: true }).waitFor()
    const camera = await page.locator('.home-map-camera').getAttribute('transform')
    assert.match(camera, /scale\(1\.5\)/)
    const hit = await page.locator('.home-map-node.search-anchor .home-map-node-dot').boundingBox()
    const sidebar = await page.locator('.graph-filter-sidebar').boundingBox()
    const card = await page.locator('.live-compound-popover').boundingBox()
    const feedback = await page.locator('.home-scope-feedback').boundingBox()
    const tools = await page.locator('.atlas-tools').boundingBox()
    const centerX = (sidebar.x + sidebar.width + card.x) / 2
    const centerY = (feedback.y + feedback.height + tools.y) / 2
    assert.ok(Math.abs(hit.x + hit.width / 2 - centerX) < 5)
    assert.ok(Math.abs(hit.y + hit.height / 2 - centerY) < 5)
  }
  await all.click()
  await nodes.nth(global.nodes.length - 1).waitFor()
  await checkFullView()
  assert.equal(await nodes.count(), global.nodes.length)
  assert.equal(await page.locator('.home-map-node.selected.search-anchor').count(), 1)
  assert.equal(requests[1].searchParams.get('selection_mode'), 'global')
  await only.click()
  const related = await nodes.count()
  assert.ok(related > local.nodes.length && related < global.nodes.length)
  await page.getByRole('button', { name: '突出关联' }).click()
  assert.equal(await page.locator('.home-map-node.is-distant').count(), global.nodes.length - related)
  await all.click()
  await checkFullView()
  assert.equal(await nodes.count(), global.nodes.length)
  assert.equal(await page.locator('.is-distant').count(), 0)
  assert.equal(requests.length, 3)
  await page.locator('.home-scope-action.ghost').click()
  await all.waitFor({ state: 'hidden' })
  assert.equal(await nodes.count(), browse.nodes.length)
})
