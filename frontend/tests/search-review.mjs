// Run against the local app and its populated API with npm run test:review.
// Defaults to http://127.0.0.1:5173 and Playwright Chromium (npx playwright install chromium).
// Set REVIEW_URL for a preview server or REVIEW_BROWSER=msedge to use installed Edge.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'

const baseURL = process.env.REVIEW_URL || 'http://127.0.0.1:5173'
const query = '柠檬烯'
const species = 'Arabidopsis thaliana'
let browser

before(async () => {
  browser = await chromium.launch({ channel: process.env.REVIEW_BROWSER })
})
after(async () => browser?.close())

async function newPage(t, width = 390) {
  const page = await browser.newPage({ baseURL, viewport: { width, height: 844 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  return page
}

async function composingEnter(page, input) {
  const url = page.url()
  const previous = await input.inputValue()
  await input.fill('柠檬')
  for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
    await input.dispatchEvent('keydown', { key: 'Enter', ...flags })
    assert.equal(page.url(), url)
  }
  await input.fill(previous)
}

test('table retains all organism choices after refresh and opens the listed references', async t => {
  const page = await newPage(t)
  await page.goto('/search')
  await page.locator('.global-nav-lang-option').getByText('中文').click()
  const input = page.locator('.search-table-search-bar input')
  await composingEnter(page, input)
  await input.fill(query)
  const response = page.waitForResponse(r => r.url().includes('/search/table?') && r.ok())
  await input.press('Enter')
  const { data } = await (await response).json()
  assert.equal(data.items.length, data.total, 'This sample needs a complete result page')
  const organisms = new Set(data.items.map(row => row.organismName || '__unknown__'))
  const matched = data.items.filter(row => row.organismName?.startsWith(species))
  assert.ok(matched.length && organisms.size > 1)
  const filters = page.locator('.search-table-filter details')
  await filters.first().locator('summary').click()
  assert.doesNotMatch(await filters.first().innerText(), /reviewed|已审核/i)
  const menu = filters.nth(1)
  const options = menu.locator('.search-table-org-item')
  const choice = options.filter({ hasText: species })
  await menu.locator('summary').click()
  await choice.waitFor()
  assert.equal(await page.locator('.search-table-filter details[open]').count(), 1)
  assert.equal(await options.count(), organisms.size)
  await choice.click()
  const waitForCount = () => page.waitForFunction(count =>
    document.querySelector('.search-table-result-count strong')?.innerText === String(count), matched.length)
  await waitForCount()
  await page.reload()
  await waitForCount()
  await menu.locator('summary').click()
  await page.waitForFunction(count => document.querySelectorAll('.search-table-org-item').length === count, organisms.size)
  assert.equal(await choice.getAttribute('aria-pressed'), 'true')
  assert.equal(await choice.locator('.search-table-org-count').innerText(), String(matched.length))
  await menu.locator('input').fill('拟南芥')
  assert.ok(await choice.isVisible())
  await menu.locator('input').press('Escape')
  assert.equal(await menu.getAttribute('open'), null)
  const link = page.locator('.search-table-card-actions button').filter({ hasText: '参考文献' }).first()
  const count = Number((await link.innerText()).match(/\d+/)[0])
  await link.click()
  await page.waitForURL(/\/enzymes\/.+\?section=references/)
  const section = page.locator('#enzyme-module-references')
  await section.waitFor()
  assert.equal(await section.locator('.enzyme-reference-row').count(), count)
  const y = (await section.boundingBox()).y
  assert.ok(y >= 0 && y < page.viewportSize().height)
  await composingEnter(page, page.locator('.enzyme-search-bar input'))
  await page.setViewportSize({ width: 320, height: 710 })
  await page.locator('.global-nav-lang-option').getByText('EN').click()
  const mode = await page.locator('.enzyme-search-bar .home-mode-toggle').boundingBox()
  const result = await page.locator('.enzyme-search-bar .home-result-toggle').boundingBox()
  assert.ok(mode.x + mode.width <= result.x, 'Search modes overlap the view switch')
  await page.goBack()
  await waitForCount()
})

test('partial pages never imply zero counts, and a failed organism request can be retried', async t => {
  const page = await newPage(t, 320)
  const row = {
    enzymeId: 'TEST', primaryName: 'Sample record', organismName: 'Alpha',
    sourceTypes: ['ai_literature'], reviewStatus: 'pending', evidenceCount: 0, ecNumbers: [],
  }
  const counts = Object.fromEntries(Array.from({ length: 101 }, (_, index) => ['Species ' + index, 1]))
  const data = { ...counts, Alpha: 2, Zeta: 1, __unknown__: 1 }
  await page.route('**/search/table?*', route => route.fulfill({
    json: { success: true, data: { items: [row], total: 105 } },
  }))
  let attempts = 0
  await page.route('**/search/table/organisms?*', route => ++attempts === 1
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: { success: true, data } }))
  await page.goto('/search?q=sample')
  await page.locator('.global-nav-lang-option').getByText('中文').click()
  const card = page.locator('.search-table-card')
  assert.match(await card.innerText(), /待审核/)
  assert.equal(await card.locator('.search-table-card-actions button').count(), 1)
  const menu = page.locator('.search-table-filter details').nth(1)
  const toggle = menu.locator('summary')
  await toggle.click()
  await menu.getByText(/重试/).waitFor()
  assert.equal(await menu.locator('.search-table-org-count').innerText(), '—')
  await toggle.click()
  await menu.locator('.search-table-org-status').waitFor({ state: 'detached' })
  await toggle.click()
  await menu.getByText(/显示更多物种/).waitFor()
  assert.equal(await menu.locator('.search-table-org-item').count(), 100)
  await menu.locator('input').fill('Zeta')
  assert.equal(await menu.locator('.search-table-org-count').innerText(), '1')
  await menu.locator('input').fill('未知物种')
  assert.equal(await menu.locator('.search-table-org-count').innerText(), '1')
  await page.locator('.global-nav-menu > summary').click()
  assert.equal(await menu.getAttribute('open'), null)
  await page.locator('.search-set-dropdown > summary').click()
  await page.locator('.search-set-option').filter({ hasText: 'Swiss-Prot' }).click()
  assert.equal(await page.locator('.global-nav-menu').getAttribute('open'), null)
  assert.match(await page.locator('.table-search-scope').innerText(), /Swiss-Prot/)
})

test('organism totals include all pages and honor source, EC and multi-term restrictions', async t => {
  const { request } = await newPage(t)
  const read = async path => {
    const result = await request.get('/api/v1/search/table' + path)
    assert.ok(result.ok())
    const json = await result.json()
    assert.ok(json.success)
    return json.data
  }
  for (const params of [
    { q: 'terpene' },
    { q: query, display_source_types: 'swiss_prot', display_ec_prefixes: '4.2.3' },
    { q: 'terpene synthase', source_types: 'swiss_prot' },
    { q: query, source_types: 'swiss_prot', display_source_types: 'trembl' },
  ]) {
    const search = new URLSearchParams(params)
    const { total } = await read('?' + search + '&limit=2')
    const counts = await read('/organisms?' + search)
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), total)
    if (params.source_types && params.display_source_types) assert.equal(total, 0)
    else assert.ok(total > 2)
  }
})

test('scoped graph counts unique records, fits narrow screens and survives navigation', async t => {
  const page = await newPage(t)
  const response = page.waitForResponse(r => r.url().endsWith('/graph/map-scope') && r.ok())
  await page.goto('/?q=' + encodeURIComponent(query))
  const { data: { graph } } = await (await response).json()
  const ids = new Set([...graph.edges.map(e => e.edgeId), ...graph.edgeGroups.flatMap(g => g.edgeIds)])
  assert.ok(ids.size > graph.edges.length)
  const stat = page.locator('.home-map-stats span:last-child')
  await stat.waitFor()
  const input = page.locator('.home-search-bar > input')
  assert.equal(await input.inputValue(), query)
  await composingEnter(page, input)
  await input.blur()
  await page.locator('.home-sidebar-reopen').click()
  await page.locator('.graph-filter-sidebar:not(.is-collapsed)').waitFor()
  await page.locator('.home-sidebar-collapse').click()
  for (const language of ['中文', 'EN']) {
    await page.locator('.global-nav-lang-option').getByText(language).click()
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      const stats = await stat.boundingBox()
      const assistant = await page.locator('.database-assistant-trigger').boundingBox()
      assert.ok(stats.x + stats.width <= assistant.x, 'Assistant overlaps footer')
      assert.ok(await stat.evaluate(e => e.scrollWidth <= e.clientWidth), 'Record count is clipped at ' + width)
      assert.equal(Number((await stat.innerText()).match(/\d+$/)[0]), ids.size)
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    }
  }
  await page.locator('.global-nav-downloads').click()
  await page.waitForURL('**/downloads')
  await page.goBack()
  await stat.waitFor()
  assert.equal(await input.inputValue(), query)
  assert.equal(Number((await stat.innerText()).match(/\d+$/)[0]), ids.size)
})
