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

test('trace keeps the next hop clickable and restores the previous view on cancel', async t => {
  const page = await newPage(t, 1366)
  await page.goto('/?mode=pathway&start=CHEBI:57907&end=variecolin')
  const start = page.locator('.trace-start-button')
  await start.waitFor()
  const camera = page.locator('.home-map-camera')
  const prior = await camera.getAttribute('transform')
  await start.click()
  assert.equal(await page.locator('.live-pathway-card').count(), 0)
  const next = page.locator('.trace-reachable .home-map-node-dot')
  await next.click({ timeout: 5000 })
  assert.equal(await page.locator('.pw-trace-current').innerText(), 'variecoladiene')
  await page.locator('.pw-trace-undo').click()
  await page.locator('.pw-trace-options button').first().click()
  assert.equal(await next.getAttribute('aria-label'), 'variecolin')
  await page.locator('.pw-trace-cancel').click()
  assert.equal(await camera.getAttribute('transform'), prior)
  await start.click()
  await next.click({ timeout: 5000 })
  await next.click({ timeout: 5000 })
  await page.locator('.live-pathway-card').waitFor({ timeout: 5000 })
  assert.equal(await page.locator('.pw-trace-bar').count(), 0)
})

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

async function checkQueueIcon(button) {
  const icon = button.locator('svg.lucide-list-plus')
  await icon.waitFor()
  const outer = await button.boundingBox()
  const inner = await icon.boundingBox()
  assert.ok(inner.width >= 14 && inner.height >= 14)
  assert.ok(Math.abs(outer.x + outer.width / 2 - inner.x - inner.width / 2) < 1)
  assert.ok(Math.abs(outer.y + outer.height / 2 - inner.y - inner.height / 2) < 1)
}

test('map controls clear the sidebar and expanded details fit the available space', async t => {
  const page = await newPage(t, 1366)
  await page.setViewportSize({ width: 1366, height: 768 })
  const graphRequests = []
  page.on('request', r => { if (r.url().includes('/api/v1/graph?')) graphRequests.push(r.url()) })
  await page.goto('/')
  const controls = page.locator('.mapping-pill > button')
  const menu = page.locator('.control-home-menu')
  const legend = page.locator('.flow-legend')
  const sidebar = await page.locator('.graph-filter-sidebar').boundingBox()
  const before = await legend.boundingBox()
  await controls.click()
  await menu.waitFor()
  const popup = await menu.boundingBox()
  assert.ok(popup.x >= sidebar.x + sidebar.width && popup.y + popup.height <= 768)
  assert.deepEqual(await legend.boundingBox(), before)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })

  await page.locator('.graph-zoom-controls button').nth(1).click()
  await page.locator('.home-map-node-dot').first().press('Enter')
  await page.locator('.compound-smiles summary').click()
  const card = page.locator('.live-compound-popover')
  assert.ok(await card.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth))
  assert.ok(await page.locator('.compound-smiles code').innerText())
  await page.locator('.popover-close-button').click()

  await page.locator('.home-map-path.multi').first().dispatchEvent('click')
  await page.locator('.live-enzyme-stack .enzyme-card').first().waitFor()
  await checkQueueIcon(page.locator('.live-enzyme-stack .card-check[aria-pressed=false]').first())
  const stack = await page.locator('.live-enzyme-stack').boundingBox()
  for (const selector of ['.atlas-tools', '.database-assistant-trigger']) {
    assert.ok(stack.y + stack.height < (await page.locator(selector).boundingBox()).y)
  }
  await page.locator('.enzyme-card-merged .enzyme-card-meta button').first().click()
  const drawer = page.locator('.merged-enzyme-drawer')
  const add = drawer.locator('.pw-drawer-add')
  const assistant = page.locator('.database-assistant-trigger')
  await add.click({ trial: true })
  assert.equal(graphRequests.length, 1)
  const pager = drawer.locator('.search-pagination')
  const choices = drawer.locator('.pw-drawer-candidate')
  const checkbox = choices.first().locator('input')
  const label = await choices.first().locator('strong').innerText()
  assert.equal(await choices.count(), 100)
  await checkbox.check()
  await pager.locator('button').last().click()
  assert.equal(await choices.count(), 100)
  assert.notEqual(await choices.first().locator('strong').innerText(), label)
  await pager.locator('button').first().click()
  assert.equal(await checkbox.isChecked(), true)
  await pager.locator('button').last().click()
  await drawer.locator('.pw-drawer-candidates-search input').fill(label)
  assert.equal(await choices.count(), 1)
  assert.equal(await checkbox.isChecked(), true)
  await drawer.locator('.pw-drawer-candidates-search input').clear()
  assert.equal(await choices.count(), 100)
  const drawerLeft = (await drawer.boundingBox()).x
  const trigger = await assistant.boundingBox()
  assert.ok(trigger.x + trigger.width < drawerLeft)
  await assistant.click()
  const panel = await page.locator('.database-assistant-panel').boundingBox()
  assert.ok(panel.x >= 0 && panel.x + panel.width < drawerLeft)
  await page.locator('.database-assistant-header button').click()

  await page.setViewportSize({ width: 390, height: 844 })
  await assistant.waitFor({ state: 'hidden' })
  await add.click({ trial: true })
  assert.ok(await pager.evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.ok(await drawer.locator('footer').evaluate(el => el.scrollWidth <= el.clientWidth))
  await drawer.locator('.pw-drawer-close').click()
  await assistant.waitFor()
  await page.locator('.home-sidebar-reopen').click()
  await controls.click()
  const inline = await menu.boundingBox()
  assert.ok(inline.y + inline.height <= (await legend.boundingBox()).y)
})

test('enzyme details show identity once in the facts table and preserve actions and fonts', async t => {
  const page = await newPage(t, 1366)
  await page.goto('/enzymes/ENZ000744')
  const detail = page.locator('.enzyme-detail-page')
  const facts = detail.locator('.detail-facts')
  await facts.waitFor()
  const text = await detail.innerText()
  for (const value of ['ENZ000744', 'E0D7H5', 'Brassicicene C biosynthetic gene cluster protein 3', await facts.locator('dd').first().innerText()]) {
    assert.equal(text.split(value).length - 1, 1, value)
  }
  assert.match(await facts.getByRole('link', { name: 'E0D7H5' }).getAttribute('href'), /uniprot\.org\/uniprotkb\/E0D7H5/)
  const queue = detail.locator('button[aria-pressed]').first()
  await queue.click()
  assert.equal(await queue.getAttribute('aria-pressed'), 'true')
  await queue.click()
  assert.equal(await queue.getAttribute('aria-pressed'), 'false')
  for (const language of ['中文', 'EN']) {
    await page.locator('.global-nav-lang-option').getByText(language).click()
    const fonts = await detail.locator('h1, h3, button, dt, dd, a, code').evaluateAll(nodes =>
      [...new Set(nodes.map(node => getComputedStyle(node).fontFamily))])
    assert.equal(fonts.length, 1)
  }
  await page.setViewportSize({ width: 320, height: 780 })
  assert.ok(await facts.evaluate(el => el.scrollWidth <= el.clientWidth))
  await detail.getByRole('button', { name: 'Export record' }).click({ trial: true })
})

test('graph controls follow the trigger when the sidebar scrolls or the window resizes', async t => {
  const page = await newPage(t, 1200)
  await page.setViewportSize({ width: 1200, height: 650 })
  await page.goto('/')
  const sidebar = page.locator('.graph-filter-sidebar')
  await page.locator('.mapping-pill > button').click()
  await sidebar.evaluate(el => { el.scrollTop = el.scrollHeight })
  for (const height of [650, 900]) {
    await page.setViewportSize({ width: 1200, height })
    await page.waitForFunction(() => {
      const button = document.querySelector('.mapping-pill > button').getBoundingClientRect()
      const panel = document.querySelector('.graph-filter-sidebar').getBoundingClientRect()
      const menu = document.querySelector('.control-home-menu').getBoundingClientRect()
      return menu.left >= panel.right && menu.top >= panel.top &&
        Math.abs(menu.top - Math.min(button.top, panel.bottom - menu.height)) < 1
    }, undefined, { timeout: 5000 })
  }
})

test('single clicks toggle the current result and a double click opens that enzyme', async t => {
  const page = await newPage(t, 1366)
  const response = page.waitForResponse(r => r.url().includes('/search/table?') && r.ok())
  await page.goto('/search?q=' + encodeURIComponent(query))
  const { data } = await (await response).json()
  const cards = page.locator('.search-table-card')
  const first = cards.first()
  const title = first.locator('h3')
  await title.click()
  assert.equal(await first.getAttribute('aria-current'), 'true')
  await title.click()
  assert.equal(await page.locator('.search-table-card.selected').count(), 0)
  await cards.nth(1).locator('h3').click()
  await title.click()
  assert.equal(await page.locator('.search-table-card.selected').count(), 1)
  await first.locator('.search-table-card-check').dblclick()
  assert.equal(await first.getAttribute('aria-current'), 'true')
  assert.equal(new URL(page.url()).pathname, '/search')
  await title.dblclick()
  await page.waitForURL('**/enzymes/' + encodeURIComponent(data.items[0].enzymeId))
})

test('queue selection leaves the title clear and export fields use two columns', async t => {
  const page = await newPage(t, 1366)
  const previews = []
  page.on('request', request => {
    if (request.url().endsWith('/download/preview')) previews.push(request.url())
  })
  await page.goto('/search?q=' + encodeURIComponent(query))
  const card = page.locator('.search-table-card').first()
  await checkQueueIcon(card.locator('.search-table-card-check'))
  await card.locator('.search-table-card-check').click()
  await card.locator('.search-table-card-check.checked').waitFor()
  assert.equal(await card.getAttribute('aria-current'), null)
  await card.locator('h3').click()
  assert.equal(await card.evaluate(el => getComputedStyle(el, '::after').content), 'none')
  await page.locator('.global-nav-downloads').click()
  await page.locator('.downloads-field-item').first().waitFor()
  assert.equal(await page.locator('.downloads-format-item').count(), 6)
  for (const selector of ['.downloads-format-item', '.downloads-field-item']) {
    const items = page.locator(selector)
    const first = await items.first().boundingBox()
    const second = await items.nth(1).boundingBox()
    assert.ok(first.y === second.y && first.x + first.width <= second.x)
  }
  assert.equal(await page.locator('.downloads-preview-summary, .downloads-preview-columns').count(), 0)
  await page.locator('.downloads-format-item').filter({ hasText: 'FASTA' }).click()
  await page.locator('.downloads-column-quick button').last().click()
  assert.ok(await page.locator('.download-submit-pill').isDisabled())
  await page.locator('.downloads-format-item').filter({ hasText: 'CSV' }).click()
  assert.ok(await page.locator('.download-submit-pill').isEnabled())
  assert.deepEqual(previews, [])
})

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

test('pathway messages follow language changes and the overview is removed', async t => {
  const page = await newPage(t, 1440)
  const graph = {
    nodes: [
      { compoundId: 'CHEBI:15384', name: 'limonene' },
      { compoundId: 'CHEBI:17580', name: 'geraniol' },
    ],
    edges: [], edgeGroups: [],
  }
  let failSearch = false
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/search/pathways' && failSearch) {
      await route.fulfill({ status: 503, json: {} })
      return
    }
    const data = path === '/api/v1/search/pathways' ? { items: [], total: 0, graph }
      : path === '/api/v1/graph' ? graph : {}
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/?mode=pathway&start=CHEBI%3A15384&end=CHEBI%3A17580')
  const message = page.locator('.home-noresult-panel p')
  await page.waitForFunction(() => document.querySelector('.home-noresult-panel p')?.textContent.includes('未找到'))
  assert.match(await message.innerText(), /6.*CHEBI:15384.*CHEBI:17580/)
  assert.doesNotMatch(await message.innerText(), /No pathway|Try fewer/)
  assert.equal(await page.locator('.atlas-overview').count(), 0)
  assert.equal(await page.getByRole('button', { name: '缩略图', exact: true }).count(), 0)
  assert.equal(await page.locator('.pw-slot-input').first().getAttribute('placeholder'), '起点化合物（名称／编号／ChEBI）')
  assert.equal(await page.locator('.pw-add-via').innerText(), '添加途经点')
  await page.locator('.global-nav-lang-option').getByText('EN', { exact: true }).click()
  assert.match(await message.innerText(), /No pathway found from “CHEBI:15384” to “CHEBI:17580”/)
  assert.equal(await page.locator('.pw-run').innerText(), 'Find pathways')
  assert.equal(await page.getByRole('button', { name: 'Overview', exact: true }).count(), 0)
  await page.locator('.global-nav-lang-option').getByText('中文', { exact: true }).click()
  assert.match(await message.innerText(), /未找到/)
  failSearch = true
  await page.locator('.pw-run').click()
  const error = page.locator('.pw-composer-status.is-error')
  await error.waitFor()
  assert.match(await error.innerText(), /请求失败（HTTP 503）/)
})

test('tool drawers share the navy and gold theme and structure editor follows the language', async t => {
  const page = await newPage(t, 1440)
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/v1/ketcher/search' ? { compounds: [], reactions: [] }
      : { nodes: [], edges: [], edgeGroups: [], subjects: 0 }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/')
  const openTool = async name => {
    await page.locator('.global-nav-menu > summary').click()
    await page.locator('.global-nav-menu-popover').getByRole('button', { name, exact: true }).click()
  }
  await openTool('结构检索')
  const drawer = page.locator('.structure-drawer')
  await drawer.getByRole('heading', { name: '分子结构检索', exact: true }).waitFor()
  assert.doesNotMatch(await drawer.innerText(), /画一个分子|化合物词典/)
  assert.match(await drawer.evaluate(element => getComputedStyle(element).backgroundImage), /rgb\(8, 26, 58\)/)
  const primary = drawer.locator('.structure-drawer-btn.primary')
  await page.waitForFunction(() => !document.querySelector('.structure-drawer-btn.primary').disabled)
  assert.equal(await primary.evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(237, 227, 175)')
  const frame = page.frameLocator('.structure-editor-block iframe')
  await frame.locator('[title="清空画布 (Ctrl+Del)"]').first().waitFor({ state: 'attached' })
  await primary.click()
  await drawer.getByRole('alert').waitFor()
  assert.match(await drawer.getByRole('alert').innerText(), /请先在编辑器中绘制分子结构/)
  await drawer.getByRole('button', { name: '载入示例', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.structure-drawer-status').textContent.includes('示例已载入'))
  const smiles = await page.locator('.structure-editor-block iframe').evaluate(element => element.contentWindow.ketcher.getSmiles())
  await primary.click()
  await page.waitForFunction(() => document.querySelector('.structure-drawer-status').textContent.includes('未找到匹配'))
  await frame.locator('[title^="打开"]').last().click()
  await frame.getByText('打开分子结构', { exact: true }).waitFor()
  await frame.getByText('从文件打开', { exact: true }).waitFor()
  await frame.locator('body').press('Escape')
  await drawer.locator('.structure-drawer-close').click()
  await page.locator('.global-nav-lang-option').getByText('EN', { exact: true }).click()
  await openTool('Structure search')
  await drawer.getByRole('heading', { name: 'Molecular structure search', exact: true }).waitFor()
  await frame.locator('[title="Clear Canvas (Ctrl+Del)"]').first().waitFor({ state: 'attached' })
  assert.equal(await page.locator('.structure-editor-block iframe').evaluate(element => element.contentWindow.ketcher.getSmiles()), smiles)
  await drawer.locator('.structure-drawer-close').click()
  await openTool('BLAST')
  const blast = page.locator('.blast-drawer')
  await blast.waitFor()
  assert.match(await blast.evaluate(element => getComputedStyle(element).backgroundImage), /rgb\(8, 26, 58\)/)
  assert.equal(await blast.locator('.blast-run').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(237, 227, 175)')
})

test('pages stay at the bottom, reach the last match and reuse recently viewed rows', async t => {
  const page = await newPage(t, 1366)
  const calls = []
  await page.route('**/search/table?*', route => {
    const params = new URL(route.request().url()).searchParams
    const offset = Number(params.get('offset'))
    const total = params.get('q') === 'short' ? 1 : 95869
    calls.push(offset)
    const items = Array.from({ length: Math.min(Number(params.get('limit')), total - offset) }, (_, i) => ({
      enzymeId: 'R' + (offset + i), primaryName: 'Result ' + (offset + i),
      organismName: 'Sample', sourceTypes: [], ecNumbers: [], reactionCount: 0,
    }))
    return route.fulfill({ json: { success: true, data: { items, total } } })
  })
  await page.goto('/search?q=test')
  const bar = page.locator('.search-pagination')
  const bottom = async () => {
    const rect = await bar.boundingBox()
    assert.ok(Math.abs(rect.y + rect.height - page.viewportSize().height) < 1)
    assert.equal(await bar.evaluate(el => el.scrollWidth > el.clientWidth), false)
  }
  const first = page.locator('.search-table-card h3').first()
  const ready = async n => {
    // The old page can still be idle before the new page's fetch effect starts.
    await first.filter({ hasText: new RegExp('^Result ' + n + '$') }).waitFor()
    await page.locator('.search-pagination[aria-busy=false]').waitFor()
    assert.equal(await first.innerText(), 'Result ' + n)
  }
  await ready(0)
  assert.equal(await page.locator('.search-table-card').count(), 100)
  await page.locator('.search-table-main').evaluate(el => { el.scrollTop = el.scrollHeight })
  await bottom()
  const numbers = bar.locator('button')
  await numbers.last().click()
  await ready(100)
  assert.equal(await page.locator('.search-table-main').evaluate(el => el.scrollTop), 0)
  await numbers.first().click()
  await ready(0)
  assert.deepEqual(calls, [0, 100])
  await numbers.filter({ hasText: /^959$/ }).click()
  await ready(95800)
  assert.equal(await page.locator('.search-table-card').count(), 69)
  assert.ok(await numbers.last().isDisabled())
  const size = bar.locator('input')
  await size.fill('7')
  await size.press('Enter')
  await ready(0)
  assert.equal(await page.locator('.search-table-card').count(), 7)
  await numbers.last().click()
  await ready(7)
  const input = page.locator('.search-table-search-bar input')
  await input.fill('short')
  await input.press('Enter')
  await ready(0)
  assert.equal(await page.locator('.search-table-card').count(), 1)
  await bottom()
  await page.setViewportSize({ width: 320, height: 720 })
  await bottom()
  assert.ok(await numbers.first().isDisabled() && await numbers.last().isDisabled())
})

test('table retains all organism choices after refresh and opens the listed references', async t => {
  const page = await newPage(t)
  await page.goto('/search')
  await page.locator('.global-nav-lang-option').getByText('中文').click()
  const input = page.locator('.search-table-search-bar input')
  await composingEnter(page, input)
  await input.fill(query)
  const response = page.waitForResponse(r => r.url().includes('/search/table?') && r.ok())
  await input.press('Enter')
  const firstPage = await response
  const all = new URL(firstPage.url())
  all.searchParams.set('limit', '2000')
  const { data } = await (await page.request.get(all.href)).json()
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
  await page.waitForFunction(count => document.querySelectorAll('.search-table-org-item').length === count, organisms.size)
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
  await menu.locator('.search-table-org-item').nth(1).waitFor({ state: 'detached' })
  await menu.locator('.search-table-org-item').filter({ hasText: 'Zeta' }).waitFor()
  assert.equal(await menu.locator('.search-table-org-count').innerText(), '1')
  await menu.locator('input').fill('未知物种')
  await menu.locator('.search-table-org-item').filter({ hasText: '未知物种' }).waitFor()
  assert.equal(await menu.locator('.search-table-org-count').innerText(), '1')
  await page.locator('.global-nav-menu > summary').click()
  assert.equal(await menu.getAttribute('open'), null)
  await page.locator('.search-set-dropdown > summary').click()
  const scoped = page.waitForResponse(r => r.url().includes('/search/table?') && r.url().includes('source_types=swiss_prot'))
  await page.locator('.search-set-option').filter({ hasText: 'Swiss-Prot' }).click()
  assert.equal(await page.locator('.global-nav-menu').getAttribute('open'), null)
  await scoped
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
      const map = page.locator('.home-live-map')
      const bounds = await map.boundingBox()
      const nav = await page.locator('.global-nav').boundingBox()
      assert.equal(bounds.x, 0)
      assert.equal(bounds.width, width)
      assert.equal(bounds.y, nav.y + nav.height)
      assert.equal(bounds.y + bounds.height, 844)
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

test('a one-way reaction survives expansion and reverse search swaps the endpoints', async t => {
  const page = await newPage(t, 1440)
  await page.goto('/?mode=pathway&start=variecolin&end=variecoladiene')
  await page.getByRole('button', { name: '反向检索' }).click()
  await page.locator('.pathway-row-meta').waitFor()
  assert.match(await page.locator('.pathway-row-meta').innerText(), /各步均有方向记录/)
  assert.equal(new URL(page.url()).searchParams.get('start'), 'variecoladiene')
  const mark = page.locator('.flow-mark.forward')
  assert.equal(await page.locator('.flow-mark').count(), 0)
  await page.locator('.home-edge-label').click()
  await page.locator('.live-expanded-edge[data-flow="forward"]').waitFor({ state: 'attached' })
  assert.equal(await mark.isVisible(), true)
  assert.match(await page.locator('.enzyme-card-copy').innerText(), /vrcB/)
  await page.keyboard.press('Escape')
  await page.locator('.home-map-path').waitFor({ state: 'attached' })
  assert.equal(await page.locator('.flow-mark').count(), 0)
})

test('unknown direction remains a candidate on the line and route card', async t => {
  const page = await newPage(t, 1440)
  await page.goto('/?mode=pathway&start=CHEBI:138232&end=CHEBI:138233')
  await page.locator('.pathway-row-meta').waitFor()
  assert.match(await page.locator('.pathway-row-meta').first().innerText(), /第 1 步方向未知/)
  assert.equal(await page.locator('.flow-mark').count(), 0)
  assert.equal(await page.locator('.home-map-path').evaluate(el => getComputedStyle(el).strokeDasharray), 'none')
  await page.locator('.home-edge-label').click()
  await page.locator('.flow-mark.undirected circle').first().waitFor()
  assert.equal(await page.locator('.live-expanded-edge').evaluateAll(lines =>
    lines.every(line => getComputedStyle(line).strokeDasharray === 'none')), true)
})


test('queue paginates enzymes and routes independently and exports the entire category', async t => {
  const page = await newPage(t, 1366)
  const requests = []
  page.on('request', r => { if (r.url().includes('/api/v1/graph?')) requests.push(r.url()) })
  await page.addInitScript(() => {
    const records = {}
    for (const kind of ['enzyme', 'pathway']) {
      for (let i = 1; i <= 101; i++) {
        const id = kind + i
        records[id] = { id, name: id, kind, subtitle: '', description: '', tags: [], fields: [], related: [],
          ...(kind === 'pathway' && { pathway: {
            startId: 'a', endId: 'b', stepCount: 1, compoundNames: ['A', 'B'], compoundIds: ['a', 'b'],
          } }),
        }
      }
    }
    localStorage.setItem('terpene-atlas:v1:queuedEntities', JSON.stringify(records))
    localStorage.setItem('terpene-atlas:v1:downloadedIds', JSON.stringify(Object.keys(records)))
  })
  const exported = []
  await page.route('**/download/files', route => {
    const payload = route.request().postDataJSON()
    exported.push([payload.downloadType, payload.items.length])
    return route.fulfill({ status: 400, json: { detail: 'Test only' } })
  })
  await page.goto('/downloads')
  const pager = page.locator('.downloads-main .search-pagination')
  const rows = page.locator('.download-row-enzyme')
  const tabs = page.locator('.downloads-tab')
  const submit = page.locator('.download-submit-pill')
  await pager.waitFor()
  assert.equal(await rows.count(), 100)
  const next = pager.locator('button').last()
  await next.click()
  assert.equal(await rows.count(), 1)
  assert.equal(await rows.locator('.downloads-enzyme-name').innerText(), 'enzyme101')
  await submit.click()
  await tabs.last().click()
  assert.equal(await page.locator('.downloads-pw-route').count(), 100)
  await next.click()
  assert.equal(await page.locator('.downloads-pw-route-index').innerText(), '101')
  await submit.click()
  await tabs.first().click()
  assert.equal(await rows.count(), 1)
  await rows.locator('.downloads-enzyme-remove').click()
  assert.equal(await rows.count(), 100)
  assert.ok(await next.isDisabled())
  await tabs.last().click()
  assert.equal(await page.locator('.downloads-pw-route').count(), 1)
  const size = pager.locator('input')
  await size.fill('7')
  await size.press('Enter')
  assert.equal(await page.locator('.downloads-pw-route').count(), 7)
  assert.deepEqual(exported, [['enzyme', 101], ['pathway', 101]])
  assert.equal(requests.length, 0)
})
