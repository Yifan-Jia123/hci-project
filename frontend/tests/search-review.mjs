// Run against the local app and its populated API with npm run test:review.
// Defaults to http://127.0.0.1:5173 and Playwright Chromium (npx playwright install chromium).
// Set REVIEW_URL for a preview server or REVIEW_BROWSER=msedge to use installed Edge.
// REVIEW_TIMEOUT_MS can extend the default wait for a cold or busy database.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'

const baseURL = process.env.REVIEW_URL || 'http://127.0.0.1:5173'
const reviewTimeout = Number(process.env.REVIEW_TIMEOUT_MS) || 30000
const query = '柠檬烯'
const species = 'Arabidopsis thaliana'
let browser

test('assistant dock preserves the draft and gives the page its own space', async t => {
  const page = await newPage(t, 1440)
  // 下载页不再挂悬浮入口；dock 行为与页面无关，改在首页起面板。
  await page.goto('/')
  const open = page.locator('.database-assistant-trigger')
  await open.click()
  const input = page.locator('.database-assistant textarea')
  await input.fill('查看待下载清单')
  await input.press('Control+Enter')
  await page.locator('.assistant-queue').waitFor()
  await input.fill('unfinished draft')
  await page.locator('.assistant-mode-switch').click()
  const grip = page.locator('.assistant-resizer')
  await grip.press('ArrowLeft')
  const panel = page.locator('.database-assistant-panel')
  const box = await panel.boundingBox()
  assert.equal(box.width, 406)
  assert.equal(box.y + box.height, 844)
  assert.equal((await page.locator('.main-area').boundingBox()).width, box.x)
  await page.setViewportSize({ width: 800, height: 844 })
  await grip.waitFor({ state: 'detached' })
  assert.equal((await page.locator('.main-area').boundingBox()).width, 800)
  await page.setViewportSize({ width: 1440, height: 844 })
  await grip.waitFor()
  assert.equal(await input.inputValue(), 'unfinished draft')
  assert.equal(await page.locator('.assistant-queue').count(), 1)
  await page.reload()
  await open.click()
  await grip.waitFor()
  assert.equal((await panel.boundingBox()).width, 406)
  await page.locator('.assistant-mode-switch').click()
  assert.equal((await page.locator('.main-area').boundingBox()).width, 1440)
  // 关掉面板后下载页不留任何入口按钮。
  await page.locator('.database-assistant-panel header button').last().click()
  await page.goto('/downloads')
  assert.equal(await page.locator('.database-assistant-trigger').count(), 0)
})

test('graph previews identify a node before selection dims the sky and opens its details', async t => {
  const page = await newPage(t, 1440)
  const graph = {
    nodes: [{ compoundId: 'CHEBI:15384', name: 'limonene' }],
    edges: [], edgeGroups: [],
  }
  await page.route('**/api/v1/**', route => route.fulfill({
    json: { success: true, data: route.request().url().includes('/graph') ? graph : {} },
  }))
  await page.goto('/')
  const dot = page.locator('.home-map-node-dot').first()
  await dot.waitFor()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sky = page.locator('.atlas-live-stage')
  const opacity = () => sky.evaluate(el => Number(getComputedStyle(el, '::before').opacity))
  const hint = page.locator('.map-node-hint')
  assert.equal(await opacity(), 0)
  await dot.hover()
  await hint.waitFor()
  assert.match(await hint.innerText(), /limonene/)
  assert.equal(await hint.getAttribute('data-id'), 'CHEBI:15384')
  assert.equal(await page.locator('.compound-structure, .popover-fields').count(), 0)
  assert.equal(await opacity(), 0)
  await dot.click()
  await page.locator('.live-compound-popover .compound-structure').waitFor()
  assert.equal(await hint.isVisible(), false)
  assert.ok(await opacity() > 0.5)
  assert.match(await dot.evaluate(el => getComputedStyle(el).fill), /#home-star-selected/)
  const ring = page.locator('.home-map-node.selected .home-map-node-ring')
  assert.deepEqual(await ring.evaluate(el => {
    const style = getComputedStyle(el)
    return [style.fill, style.stroke, style.pointerEvents, style.vectorEffect]
  }), ['none', 'rgb(255, 219, 128)', 'none', 'non-scaling-stroke'])
  await page.locator('.popover-close-button').click()
  assert.equal(await ring.count(), 0)
  assert.equal(await opacity(), 0)
})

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
  page.context().setDefaultTimeout(reviewTimeout)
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

async function selectDropdown(dropdown, name) {
  await dropdown.getByRole('button').click()
  await dropdown.getByRole('menuitemradio', { name, exact: true }).click()
}

const chooseMode = (scope, name) => selectDropdown(scope.locator('.home-search-modes:visible'), name)
const chooseView = (scope, name) => selectDropdown(scope.locator('.home-result-modes:visible'), name)

async function checkSuggestionWidth(page, selector) {
  const suggestions = page.locator(selector)
  await suggestions.waitFor()
  const bar = await page.locator('.home-search-console').boundingBox()
  const box = await suggestions.boundingBox()
  assert.ok(Math.abs(box.x - bar.x) < 1 && Math.abs(box.width - bar.width) < 1, selector + ' must align with the whole search bar')
  assert.ok(box.y >= bar.y + bar.height, selector + ' covers part of the search bar')
}

async function settleSearchConsole(page) {
  await page.locator('.home-search-band').evaluate(async band => {
    await document.fonts.ready
    await Promise.all(band.getAnimations({ subtree: true })
      .filter(animation => Number.isFinite(animation.effect.getComputedTiming().endTime))
      .map(animation => animation.finished.catch(() => {})))
  })
}

test('selected graph labels stay clear of the detail panel and search summary after resize', async t => {
  const page = await newPage(t, 1366)
  await page.goto('/?q=P11712')
  await page.locator('.home-scope-feedback').waitFor()
  assert.equal(await page.locator('.atlas-live-stage').getAttribute('data-reading'), 'true')
  const skip = page.locator('.atlas-tour').getByText('跳过')
  if (await skip.isVisible()) await skip.click()
  assert.equal(await page.getByText('知道了', { exact: true }).count(), 0)
  await page.locator('.home-map-node-dot').first().press('Enter')
  const card = page.locator('.live-compound-popover')
  await card.waitFor()
  for (const [width, height] of [[1366, 768], [1024, 768], [390, 844], [320, 640], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await settleSearchConsole(page)
    await page.waitForFunction(() => {
      const box = selector => document.querySelector(selector)?.getBoundingClientRect()
      const panel = box('.live-compound-popover')
      const summary = box('.home-scope-feedback')
      const overview = box('.atlas-overview')
      const clear = (a, b) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom
      if (!panel || !summary || !overview || !clear(overview, summary) || !clear(panel, summary)) return false
      if (panel.left < 0 || panel.right > innerWidth || panel.bottom > innerHeight || panel.height < 90) return false
      return ['.home-map-node-dot', '.home-map-node-name'].every(selector => {
        const target = box('.home-map-node.selected ' + selector)
        return target && target.left >= 0 && target.right <= innerWidth && target.top >= summary.bottom &&
          target.bottom < innerHeight && clear(target, panel) && clear(target, overview)
      })
    })
  }
  await card.locator('.panel-hide-button').click()
  await page.locator('.atlas-dock-tab').click()
  await card.waitFor()
})

test('one progress message, explicit graph sampling and context-aware result controls', async t => {
  const page = await newPage(t, 1366)
  let release
  const pause = new Promise(resolve => { release = resolve })
  await page.route('**/graph/map-scope', async route => {
    await pause
    await route.continue()
  })
  await page.goto('/?q=synthase')
  const status = page.locator('.map-search-transition')
  try {
    await page.getByText('正在检索数据库…', { exact: true }).waitFor()
    assert.equal(await page.locator('.home-map-feedback:visible, .home-scope-feedback:visible').count(), 1)
  } finally {
    release()
  }
  const results = page.getByRole('button', { name: '查看全部结果', exact: true })
  await results.waitFor()
  assert.equal(await status.count(), 0)
  assert.match(await page.locator('.scope-count').innerText(), /候选酶 200 个（已达上限）.*12 个代表酶/)
  await results.click()
  await page.locator('.search-table-card').first().waitFor()
  await page.locator('.search-pagination').waitFor()
  await chooseView(page, '列表')
  await page.goto('/?q=P11712')
  await results.click()
  await page.locator('.search-results-table tbody tr').first().waitFor()
  assert.equal(await page.locator('.search-table-batch-slot, .search-pagination').count(), 0)
  await page.goto('/search?q=zzzNoSuchEntry12345')
  await page.locator('.search-table-no-results').waitFor()
  assert.equal(await page.locator('.search-table-batch-slot, .search-pagination').count(), 0)
})

test('map controls clear the sidebar and expanded details fit the available space', async t => {
  const page = await newPage(t, 1366)
  await page.setViewportSize({ width: 1366, height: 768 })
  const graphRequests = []
  page.on('request', r => { if (r.url().includes('/api/v1/graph?')) graphRequests.push(r.url()) })
  await page.goto('/')
  const welcome = page.locator('.atlas-tour')
  await welcome.waitFor()
  assert.match(await welcome.innerText(), /光点.+连线/)
  assert.equal(await page.locator('.atlas-intro').count(), 0)
  await page.locator('.database-assistant-trigger').click({ trial: true })
  await welcome.getByRole('button', { name: '跳过' }).click()
  const controls = page.locator('.mapping-pill > button[popovertarget="graph-controls"]')
  const menu = page.locator('.control-home-menu')
  assert.equal(await page.locator('.graph-filter-sidebar .flow-legend').count(), 0)
  const guide = page.getByRole('button', { name: '图例与操作' })
  await guide.click()
  await page.locator('.atlas-guide').getByText('反应方向', { exact: true }).waitFor()
  await guide.click()
  const zoomControls = page.locator('.graph-zoom-controls')
  const sidebar = await page.locator('.graph-filter-sidebar').boundingBox()
  const before = await zoomControls.boundingBox()
  await controls.click()
  // The native popover opens before React positions it in the toggle handler.
  await page.locator('.mapping-pill > button[popovertarget="graph-controls"][aria-expanded="true"]').waitFor()
  await menu.waitFor()
  const popup = await menu.boundingBox()
  assert.ok(popup.x >= sidebar.x + sidebar.width && popup.y + popup.height <= 768)
  assert.deepEqual(await zoomControls.boundingBox(), before)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })

  await page.locator('.graph-zoom-controls button').nth(1).click()
  await page.locator('.home-map-node-dot').first().press('Enter')
  await page.locator('.compound-smiles summary').click()
  const card = page.locator('.live-compound-popover')
  assert.ok(await card.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth))
  assert.ok(await page.locator('.compound-smiles code').innerText())
  await page.locator('.popover-close-button').click()

  // The local Swiss-Prot-only dataset has no two-page merged group. Keep
  // the real expansion and supply a deterministic second source for paging.
  const groups = page.locator('.home-edge-label')
  const sizes = (await groups.allTextContents()).map(label => Number(label.match(/×\s*(\d+)/)?.[1] ?? 0))
  if (Math.max(...sizes) <= 100) {
    await page.route('**/graph/edge-groups/*/edges*', async route => {
      const response = await route.fetch()
      const json = await response.json()
      const [edge] = json.data.edges
      for (let i = 0; i < 200; i++) {
        const enzymeId = 'TEST-' + String(i).padStart(3, '0')
        json.data.edges.push({
          ...edge, edgeId: enzymeId, enzymeId, sourceType: 'trembl',
          card: { ...edge.card, enzymeId, uniprotId: enzymeId, sourceType: 'trembl' },
        })
      }
      await route.fulfill({ response, json })
    })
  }
  await groups.nth(sizes.indexOf(Math.max(...sizes))).dispatchEvent('click')
  await page.locator('.live-enzyme-stack .enzyme-card').first().waitFor()
  await checkQueueIcon(page.locator('.live-enzyme-stack .card-check[aria-pressed=false]').first())
  const stack = await page.locator('.live-enzyme-stack').boundingBox()
  assert.ok(stack.y + stack.height < (await page.locator('.atlas-tools').boundingBox()).y)
  const launcher = await page.locator('.global-nav .database-assistant-trigger').boundingBox()
  assert.ok(launcher.y + launcher.height <= stack.y)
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
  assert.ok(trigger.y + trigger.height <= (await drawer.boundingBox()).y)
  await assistant.click()
  const panel = await page.locator('.database-assistant-panel').boundingBox()
  assert.ok(panel.x >= 0 && panel.x + panel.width < drawerLeft)
  await page.locator('.database-assistant-header').getByRole('button', { name: '关闭助手' }).click()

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
  assert.ok(inline.y + inline.height <= (await zoomControls.boundingBox()).y)
})

test('enzyme details show identity once in the facts table and preserve actions and fonts', async t => {
  const page = await newPage(t, 1366)
  const response = page.waitForResponse(r => r.url().endsWith('/api/v1/enzymes/ENZ000744') && r.ok())
  await page.goto('/enzymes/ENZ000744')
  const { data } = await (await response).json()
  const detail = page.locator('.enzyme-detail-page')
  const facts = detail.locator('.detail-facts')
  await facts.waitFor()
  const text = await detail.innerText()
  for (const value of ['ENZ000744', data.uniprotId, data.primaryName]) {
    assert.ok(value)
    assert.equal(text.split(value).length - 1, 1, value)
  }
  const url = new URL(await facts.getByRole('link', { name: data.uniprotId }).getAttribute('href'))
  assert.match(url.hostname, /(^|\.)uniprot\.org$/)
  assert.equal(url.pathname, '/uniprotkb/' + data.uniprotId)
  const actions = detail.locator('.detail-hero-actions')
  assert.equal(await actions.getByRole('button').count(), 1)
  const queue = actions.locator('button[aria-pressed]')
  await queue.click()
  assert.equal(await queue.getAttribute('aria-pressed'), 'true')
  await queue.click()
  assert.equal(await queue.getAttribute('aria-pressed'), 'false')
  for (const language of ['中文', 'EN']) {
    await page.locator('.global-nav-lang-option').getByText(language).click()
    for (const [selector, family] of [
      ['h1, h3', 'Georgia'], ['button, dt', 'Segoe UI'],
      ['.detail-facts > div:first-child dd', 'Cambria'], ['.record-id, code', 'Cascadia Mono'],
    ]) {
      const fonts = await detail.locator(selector).evaluateAll(nodes =>
        [...new Set(nodes.map(node => getComputedStyle(node).fontFamily.split(',')[0].replaceAll('"', '')))])
      assert.deepEqual(fonts, [family], selector)
    }
  }
  await page.setViewportSize({ width: 320, height: 780 })
  assert.ok(await facts.evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.equal(await actions.getByRole('button').count(), 1)
  await queue.click({ trial: true })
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

test('card clicks toggle the current result and the enzyme name opens its detail', async t => {
  const page = await newPage(t, 1366)
  const response = page.waitForResponse(r => r.url().includes('/search/table?') && r.ok())
  await page.goto('/search?q=' + encodeURIComponent(query))
  const { data } = await (await response).json()
  const cards = page.locator('.search-table-card')
  const first = cards.first()
  const body = first.locator('.search-table-card-id')
  await body.click()
  assert.equal(await first.getAttribute('aria-current'), 'true')
  await body.click()
  assert.equal(await page.locator('.search-table-card.selected').count(), 0)
  await cards.nth(1).locator('.search-table-card-id').click()
  await body.click()
  assert.equal(await page.locator('.search-table-card.selected').count(), 1)
  const queueButton = first.locator('.search-table-card-check')
  await queueButton.click()
  assert.equal(await first.getAttribute('aria-current'), 'true')
  assert.equal(new URL(page.url()).pathname, '/search')
  assert.equal(await first.locator('input[type="checkbox"]').count(), 0)
  await body.dblclick()
  await page.waitForURL('**/enzymes/' + encodeURIComponent(data.items[0].enzymeId))
})

test('search library reuses the graph search console', async t => {
  const page = await newPage(t, 1440)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/search')
  const input = page.locator('.search-table-search-bar input.home-search-input')
  await input.waitFor()
  assert.deepEqual(await page.locator('.home-search-modes button').allInnerTexts(), ['关键词'])
  assert.deepEqual(await page.locator('.home-result-modes button').allInnerTexts(), ['卡片'])
  assert.equal(await input.getAttribute('placeholder'), '酶名、化合物、物种或编号')
  await settleSearchConsole(page)
  const consoleBox = await page.locator('.home-search-console').boundingBox()
  const bandBox = await page.locator('.home-search-band').boundingBox()
  const go = page.locator('.home-search-go')
  assert.ok(consoleBox.width >= 740 && consoleBox.width <= 800 && consoleBox.height === 50)
  assert.ok(bandBox.height <= 90)
  assert.equal((await go.boundingBox()).height, 38)
  assert.equal(await go.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(242, 195, 93)')
  const field = page.locator('.search-table-search-bar')
  assert.equal(await field.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(248, 241, 226)')
  assert.equal(await field.evaluate(el => getComputedStyle(el, '::before').content), 'none')
  await input.focus()
  const focused = await field.evaluate(el => {
    el.getAnimations().forEach(animation => animation.finish())
    const style = getComputedStyle(el)
    return { shadow: style.boxShadow, borderColor: style.borderTopColor }
  })
  assert.equal(focused.shadow, 'none')
  assert.equal(focused.borderColor, 'rgb(198, 137, 34)')
  const bodyTop = await page.locator('.search-table-body').evaluate(el => el.getBoundingClientRect().top)
  assert.ok(bodyTop >= bandBox.y + bandBox.height - 1)
  await chooseMode(page, '通路检索')
  await page.locator('.home-pathway-form').waitFor()
})

test('one search entry keeps the keyword across graph, list and cards', async t => {
  const page = await newPage(t, 1440)
  const graph = { nodes: [{ compoundId: 'CHEBI:15384', name: 'limonene' }], edges: [], edgeGroups: [] }
  await page.route('**/api/v1/**', route => route.fulfill({
    json: { success: true, data: route.request().url().includes('/graph') ? graph : { items: [], total: 0 } },
  }))
  await page.goto('/?q=limonene&mode=enzyme')
  const current = page.locator('.home-map-page:not(.map-hidden)')
  const input = current.locator('.home-search-input')
  await page.locator('.home-map-node-dot').first().waitFor()
  assert.equal(await page.locator('.global-nav-tab.is-active').innerText(), '搜索')
  for (const label of ['列表', '卡片', '图谱']) {
    await chooseView(current, label)
    await current.locator('.home-result-modes .search-dropdown-trigger', { hasText: label }).waitFor()
    assert.equal(await input.inputValue(), 'limonene')
    assert.equal(new URL(page.url()).searchParams.get('q'), 'limonene')
    assert.equal(await page.locator('.home-search-input:visible').count(), 1)
  }
})

test('list views switch without refetching and batch selection survives paging', async t => {
  const page = await newPage(t, 1366)
  const requests = []
  const rows = Array.from({ length: 7 }, (_, i) => ({
    enzymeId: 'ROW' + i,
    primaryName: (i === 0 ? 'A very long enzyme name that should wrap across two lines in the table view ' : 'Sample enzyme ') + i,
    uniprotId: 'P0000' + i,
    organismName: 'Arabidopsis thaliana',
    geneName: 'GEN' + i,
    ecNumbers: i === 0 ? ['4.2.3.75', '4.2.3.76', '4.2.3.77'] : ['4.2.3.' + (70 + i)],
    sourceTypes: ['swiss_prot'],
    reactionCount: i + 1,
    reviewStatus: 'pending',
    evidenceCount: 0,
  }))
  await page.route('**/search/table?*', route => {
    const params = new URL(route.request().url()).searchParams
    const offset = Number(params.get('offset') || 0)
    const limit = Number(params.get('limit') || 100)
    const q = params.get('q') || 'sample'
    requests.push([q, offset, limit])
    const items = rows.slice(offset, offset + limit).map(row => ({ ...row, primaryName: q + ' · ' + row.primaryName }))
    return route.fulfill({ json: { success: true, data: { items, total: rows.length } } })
  })
  await page.goto('/search?q=sample')
  await page.locator('.search-table-card').nth(6).waitFor()
  const card = page.locator('.search-table-card').first()
  assert.match(await card.evaluate(el => getComputedStyle(el).backgroundImage), /19, 41, 77/)
  await page.locator('.global-nav-theme').click()
  assert.equal(await card.evaluate(el => getComputedStyle(el).backgroundImage), 'none')
  await page.locator('.global-nav-theme').click()
  const scroller = page.locator('.search-table-scroll')
  const viewSwitch = page.locator('.search-table-page .search-result-view-switch')
  const trigger = viewSwitch.getByRole('button')
  assert.equal(await trigger.innerText(), '卡片')
  assert.equal(await page.locator('.search-result-view-label').count(), 0)
  await trigger.click()
  assert.deepEqual(await viewSwitch.getByRole('menuitemradio').allInnerTexts(), ['图谱', '列表', '卡片'])
  assert.equal(await viewSwitch.getByRole('menuitemradio', { checked: true }).innerText(), '卡片')
  assert.equal(requests.length, 1)
  await viewSwitch.getByRole('menuitemradio', { name: '列表' }).click()
  const table = page.locator('.search-results-table')
  await table.waitFor()
  assert.equal(await page.locator('.search-table-card').count(), 0)
  assert.equal(requests.length, 1)
  assert.equal(await trigger.innerText(), '列表')
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(await table.locator('thead th').first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(11, 33, 72)')
  assert.equal(await table.locator('thead th.st-actions').evaluate(el => getComputedStyle(el).position), 'sticky')
  assert.equal(await table.locator('tbody tr').first().locator('td.st-actions').evaluate(el => getComputedStyle(el).position), 'sticky')
  const width = async cls => (await table.locator('thead th.' + cls).boundingBox()).width
  assert.ok(Math.abs((await width('st-check')) - 44) <= 1)
  assert.ok((await width('st-name')) >= 260)
  assert.ok(Math.abs((await width('st-uniprot')) - 130) <= 1)
  assert.ok(Math.abs((await width('st-organism')) - 200) <= 1)
  assert.ok(Math.abs((await width('st-ec')) - 170) <= 1)
  assert.ok(Math.abs((await width('st-source')) - 110) <= 1)
  assert.ok(Math.abs((await width('st-reactions')) - 90) <= 1)
  assert.ok(Math.abs((await width('st-actions')) - 130) <= 1)
  const firstRow = table.locator('tbody tr').first()
  await firstRow.locator('td.st-organism').click()
  assert.equal(await firstRow.getAttribute('aria-current'), 'true')
  assert.equal(await firstRow.evaluate(el => el.classList.contains('is-highlighted')), true)
  assert.equal(await firstRow.locator('td.st-check input').isChecked(), false)
  await firstRow.locator('td.st-check input').check()
  assert.equal(await firstRow.evaluate(el => el.classList.contains('is-batch-selected')), true)
  assert.equal(await firstRow.locator('td.st-check').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(52, 68, 103)')
  assert.match(await page.locator('.search-table-batch-bar').innerText(), /已选择 1 条/)
  assert.equal(await firstRow.locator('.search-table-ec-text').count(), 2)
  assert.equal(await firstRow.locator('.search-table-ec-more').innerText(), '+1')
  const nameLink = firstRow.locator('.search-table-name-link')
  assert.match(await nameLink.getAttribute('title'), /very long enzyme name/)
  assert.ok(await nameLink.evaluate(el => el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) * 2 + 1))
  const queueButton = firstRow.locator('.search-table-row-queue')
  await queueButton.click()
  await queueButton.locator('svg.lucide-check').waitFor()
  assert.match(await queueButton.innerText(), /已加入清单/)
  assert.equal(await firstRow.getAttribute('aria-current'), 'true')
  await page.locator('.search-table-batch-clear').click()
  await page.locator('.search-table-batch-bar').waitFor({ state: 'detached' })
  const pager = page.locator('.search-pagination')
  const size = pager.locator('input')
  const sized = page.waitForResponse(r => r.url().includes('/search/table?') && r.url().includes('limit=3'))
  await size.fill('3')
  await size.press('Enter')
  await sized
  await page.waitForFunction(() => document.querySelectorAll('.search-results-table tbody tr').length === 3)
  const boxes = table.locator('tbody tr td.st-check input')
  const bar = page.locator('.search-table-batch-bar')
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  assert.match(await bar.innerText(), /已选择 2 条/)
  const pageToggle = bar.locator('.search-table-batch-page')
  assert.match(await pageToggle.innerText(), /全选当前页/)
  await pageToggle.click()
  assert.match(await bar.innerText(), /已选择 3 条/)
  assert.equal(await pageToggle.getAttribute('aria-pressed'), 'true')
  assert.match(await pageToggle.innerText(), /取消当前页/)
  await pageToggle.click()
  await bar.waitFor({ state: 'detached' })
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  const pageTwo = page.waitForResponse(r => r.url().includes('/search/table?') && r.url().includes('offset=3'))
  await pager.locator('button').last().click()
  await pageTwo
  await page.waitForFunction(() => document.querySelector('.search-table-name-link')?.getAttribute('title')?.includes('Sample enzyme 3'))
  assert.match(await bar.innerText(), /已选择 2 条/)
  await bar.locator('.search-table-batch-page').click()
  assert.match(await bar.innerText(), /已选择 5 条/)
  const beforeSwitch = requests.length
  await selectDropdown(viewSwitch, '卡片')
  await page.locator('.search-table-card').nth(2).waitFor()
  assert.equal(requests.length, beforeSwitch)
  assert.equal(await page.locator('.search-table-card input').count(), 0)
  assert.equal(await page.locator('.search-table-card.batch-selected').count(), 0)
  assert.equal(await page.locator('.search-table-batch-bar').count(), 0)
  await selectDropdown(viewSwitch, '列表')
  await table.waitFor()
  assert.equal(await table.locator('tbody tr.is-batch-selected').count(), 3)
  assert.match(await bar.innerText(), /已选择 5 条/)
  const input = page.locator('.search-table-search-bar input')
  const otherQuery = page.waitForResponse(r => r.url().includes('/search/table?') && r.url().includes('q=other'))
  await input.fill('other')
  await input.press('Enter')
  await otherQuery
  await bar.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.querySelector('.search-table-name-link')?.getAttribute('title')?.startsWith('other'))
  await boxes.first().check()
  await bar.waitFor()
  await page.locator('.search-filter-trigger').click()
  const firstFilter = page.locator('.search-table-filter details').first()
  await firstFilter.locator('summary').click()
  const filtered = page.waitForResponse(r => r.url().includes('/search/table?') && r.url().includes('display_source_types=swiss_prot'))
  await firstFilter.locator('.search-table-chip').first().click()
  await filtered
  await bar.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.keyboard.press('Escape')
  await page.locator('.search-results-table.is-compact').waitFor()
  assert.equal(await scroller.evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.match(await firstRow.locator('.st-identity').innerText(), /Arabidopsis thaliana/)
  assert.match(await firstRow.locator('.st-identity').innerText(), /P00000/)
  const columns = table.locator('.st-columns-toggle')
  await boxes.first().check()
  await columns.click()
  await firstRow.locator('td.st-ec').waitFor()
  assert.equal(await scroller.evaluate(el => el.scrollWidth > el.clientWidth), true)
  await columns.click()
  assert.ok(await boxes.first().isChecked())
  const activeFilter = page.locator('.search-active-filters button')
  assert.match(await activeFilter.innerText(), /Swiss-Prot/)
  await activeFilter.click()
  await activeFilter.waitFor({ state: 'detached' })
})

test('batch add deduplicates against the download list and clearing keeps it', async t => {
  const page = await newPage(t, 1366)
  const rows = Array.from({ length: 4 }, (_, i) => ({
    enzymeId: 'B' + i,
    primaryName: 'Batch enzyme ' + i,
    uniprotId: 'Q0000' + i,
    organismName: 'Sample',
    sourceTypes: ['swiss_prot'],
    ecNumbers: ['4.2.3.' + (70 + i)],
    reactionCount: 1,
  }))
  await page.route('**/search/table?*', route => route.fulfill({ json: { success: true, data: { items: rows, total: rows.length } } }))
  await page.goto('/search?q=batch')
  const cards = page.locator('.search-table-card')
  await cards.nth(3).waitFor()
  const viewSwitch = page.locator('.search-table-page .search-result-view-switch')
  await selectDropdown(viewSwitch, '列表')
  const table = page.locator('.search-results-table')
  await table.waitFor()
  const lines = table.locator('tbody tr')
  const badge = page.locator('.global-nav-downloads-badge')
  const badgeCount = n => page.waitForFunction(value =>
    document.querySelector('.global-nav-downloads-badge')?.innerText === String(value), n)
  await lines.nth(0).locator('.search-table-row-queue').click()
  await lines.nth(0).locator('.search-table-row-queue.checked').waitFor()
  await badgeCount(1)
  const boxes = table.locator('tbody tr td.st-check input')
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  const bar = page.locator('.search-table-batch-bar')
  assert.match(await bar.innerText(), /已选择 2 条/)
  const add = bar.locator('.search-table-batch-add')
  await add.click()
  await bar.locator('.search-table-batch-feedback').waitFor()
  assert.match(await bar.locator('.search-table-batch-feedback').innerText(), /已加入下载清单 1 条（另有 1 条已在清单中）/)
  await badgeCount(2)
  await lines.nth(1).locator('.search-table-row-queue.checked').waitFor()
  await add.click()
  await page.waitForFunction(() => document.querySelector('.search-table-batch-feedback')?.innerText.includes('所选 2 条均已加入下载清单'))
  assert.equal(await badge.innerText(), '2')
  await bar.locator('.search-table-batch-clear').click()
  await bar.waitFor({ state: 'detached' })
  assert.equal(await badge.innerText(), '2')
  assert.equal(await lines.nth(0).locator('.search-table-row-queue.checked').count(), 1)
  assert.equal(await lines.nth(1).locator('.search-table-row-queue.checked').count(), 1)
  await boxes.nth(2).check()
  await boxes.nth(3).check()
  await bar.locator('.search-table-batch-add').click()
  await page.waitForFunction(() => document.querySelector('.search-table-batch-feedback')?.innerText.includes('已加入下载清单 2 条'))
  await badgeCount(4)
  await bar.locator('.search-table-batch-clear').click()
  await bar.waitFor({ state: 'detached' })
  await selectDropdown(viewSwitch, '卡片')
  await cards.nth(3).waitFor()
  assert.equal(await page.locator('.search-table-card-check.checked').count(), 4)
  assert.equal(await page.locator('.search-table-card input').count(), 0)
  await cards.nth(0).locator('.search-table-card-id').click()
  assert.equal(await page.locator('.search-table-card.selected').count(), 1)
  assert.equal(await cards.nth(0).getAttribute('aria-current'), 'true')
  assert.equal(await cards.nth(0).locator('.search-table-card-check.checked').count(), 1)
  await cards.nth(1).locator('.search-table-card-id').click()
  assert.equal(await page.locator('.search-table-card.selected').count(), 1)
  assert.equal(await cards.nth(0).getAttribute('aria-current'), null)
  assert.equal(await cards.nth(1).getAttribute('aria-current'), 'true')
})

test('blast hits use the shared table with alignment columns and batches', async t => {
  const page = await newPage(t, 1366)
  const hits = [
    { enzymeId: 'BL0', subjectType: 'canonical', subjectLength: 612, eValue: 3.2e-80, identity: 98.6, queryCover: 96.4, alignmentLength: 580, bitscore: 542.3 },
    { enzymeId: 'BL1', subjectType: 'isoform', isoformId: 'P10002-2', subjectLength: 598, eValue: 1e-50, identity: 91.2, queryCover: 88.5, alignmentLength: 540, bitscore: 410.8 },
    { enzymeId: 'BL2', subjectType: 'canonical', subjectLength: 590, eValue: 0.004, identity: 64, queryCover: 55.1, alignmentLength: 320, bitscore: 120 },
  ]
  const session = { id: 123456789, payload: { queryLength: 612, searchedSubjects: 48231, threshold: 0.012, hits } }
  await page.addInitScript(value => {
    localStorage.setItem('terpene-atlas:v1:blastSession', JSON.stringify(value))
  }, session)
  const rows = [
    { enzymeId: 'BL0', primaryName: '(-)-Limonene synthase A', uniprotId: 'P10001', organismName: 'Mentha spicata', ecNumbers: ['4.2.3.20', '4.2.3.75', '4.2.3.99'], sourceTypes: ['swiss_prot'], reactionCount: 2 },
    { enzymeId: 'BL1', primaryName: 'Limonene synthase isoform B', uniprotId: 'P10002', organismName: 'Arabidopsis thaliana', ecNumbers: ['4.2.3.20'], sourceTypes: ['trembl'], reactionCount: 1 },
    { enzymeId: 'BL2', primaryName: 'Pinene synthase', uniprotId: 'P10003', organismName: 'Saccharomyces cerevisiae', ecNumbers: [], sourceTypes: ['ai_literature'], reactionCount: 0 },
  ]
  let byIdsCalls = 0
  await page.route('**/search/table/by-ids', route => {
    byIdsCalls += 1
    return route.fulfill({ json: { success: true, data: { items: rows, total: rows.length } } })
  })
  await page.goto('/search?mode=blast')
  await page.locator('.search-table-card').nth(2).waitFor()
  const before = byIdsCalls
  const viewSwitch = page.locator('.search-table-page .search-result-view-switch')
  await selectDropdown(viewSwitch, '列表')
  const table = page.locator('.search-results-table.is-blast')
  await table.waitFor()
  assert.equal(byIdsCalls, before)
  const headers = (await table.locator('thead th').allInnerTexts()).map(text => text.trim())
  for (const label of ['排名', '类型', '相似度', '覆盖度', 'E-value', '比对得分']) assert.ok(headers.includes(label), label)
  const lines = table.locator('tbody tr')
  assert.equal((await lines.nth(0).locator('td.st-rank').innerText()).trim(), '#1')
  assert.match(await lines.nth(0).locator('td.st-type').innerText(), /canonical/)
  assert.equal((await lines.nth(1).locator('.blast-subject-tag.isoform').innerText()).trim(), 'isoform P10002-2')
  assert.equal((await lines.nth(0).locator('td.st-mono').nth(0).innerText()).trim(), '98.6%')
  assert.equal((await lines.nth(1).locator('td.st-mono').nth(2).innerText()).trim(), '1.00e-50')
  assert.equal((await lines.nth(2).locator('td.st-mono').nth(3).innerText()).trim(), '120.0')
  assert.equal(await lines.nth(0).locator('.search-table-ec-more').innerText(), '+1')
  const boxes = table.locator('tbody tr td.st-check input')
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  const bar = page.locator('.search-table-batch-bar')
  assert.match(await bar.innerText(), /已选择 2 条/)
  const selectAll = table.locator('thead th.st-check input')
  assert.equal(await selectAll.evaluate(el => el.indeterminate), true)
  await selectAll.check()
  assert.match(await bar.innerText(), /已选择 3 条/)
  await lines.nth(2).locator('td.st-organism').click()
  assert.equal(await lines.nth(2).getAttribute('aria-current'), 'true')
  assert.match(await bar.innerText(), /已选择 3 条/)
})

test('queue selection leaves the title clear and export fields use two columns', async t => {
  const page = await newPage(t, 1366)
  const previews = []
  page.on('request', request => {
    if (request.url().endsWith('/download/preview')) previews.push(request.url())
  })
  await page.goto('/search?q=' + encodeURIComponent(query))
  const card = page.locator('.search-table-card').first()
  const queueButton = card.locator('.search-table-card-check')
  await queueButton.locator('svg.lucide-list-plus').waitFor()
  assert.match(await queueButton.innerText(), /加入清单|Add to list/)
  await queueButton.click()
  await card.locator('.search-table-card-check.checked').waitFor()
  assert.match(await queueButton.innerText(), /已加入清单|Queued/)
  assert.equal(await card.getAttribute('aria-current'), null)
  await card.locator('.search-table-card-id').click()
  assert.equal(await card.getAttribute('aria-current'), 'true')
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

test('pathway messages follow language changes and the overview remains available', async t => {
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
  const overview = page.locator('.atlas-overview')
  await overview.waitFor()
  assert.match(await overview.getAttribute('aria-label'), /星图总览/)
  assert.equal(await page.locator('.pw-slot-input').first().getAttribute('placeholder'), '化合物名称或编号')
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

test('homepage search console switches modes in place and remembers both drafts', async t => {
  const page = await newPage(t, 1440)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('**/api/v1/compounds/suggest?*', route => route.fulfill({
    json: { success: true, data: [{ compoundId: 'CHEBI:15384', name: 'limonene', chebiId: 'CHEBI:15384' }] },
  }))
  const graphRequests = []
  page.on('request', r => { if (r.url().includes('/api/v1/graph?')) graphRequests.push(r.url()) })
  await page.goto('/')
  const header = page.locator('.home-search-header')
  const bandLocator = page.locator('.home-search-band')
  const inputLocator = page.locator('.home-search-input')
  await inputLocator.waitFor()
  await page.locator('.home-map-node-dot').first().waitFor()
  const modeTrigger = page.locator('.home-search-modes .search-dropdown-trigger')
  assert.equal(await modeTrigger.innerText(), '关键词')
  await modeTrigger.click()
  assert.deepEqual(await page.getByRole('menuitemradio').allInnerTexts(), ['关键词检索', '通路检索', 'BLAST 同源检索', '结构检索'])
  await page.keyboard.press('Escape')
  assert.ok(await modeTrigger.evaluate(el => el === document.activeElement))
  assert.equal(await inputLocator.getAttribute('placeholder'), '酶名、化合物、物种或编号')

  await settleSearchConsole(page)
  const fieldBox = await page.locator('.home-search-field').boundingBox()
  const bandBox = await bandLocator.boundingBox()
  const modeBox = await page.locator('.home-search-modes').boundingBox()
  const resultBox = await page.locator('.home-result-modes').boundingBox()
  const goBox = await page.locator('.home-search-go').boundingBox()
  const consoleBox = await page.locator('.home-search-console').boundingBox()
  const nav = page.locator('.global-nav')
  assert.equal(await nav.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(248, 241, 226)')
  assert.equal(await header.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  assert.ok(consoleBox.width >= 740 && consoleBox.width <= 800 && consoleBox.height === 50)
  assert.ok(Math.abs(consoleBox.x + consoleBox.width / 2 - 720) <= 2)
  assert.ok(consoleBox.y >= (await nav.boundingBox()).height + 16)
  assert.ok(bandBox.height <= 90)
  assert.ok(fieldBox.width >= 600 && fieldBox.height >= 40)
  assert.ok(resultBox.width >= 90 && resultBox.width <= 120 && resultBox.x >= consoleBox.x + consoleBox.width)
  assert.ok(modeBox.x + modeBox.width <= resultBox.x, 'Mode toggle overlaps result toggle')
  assert.ok(Math.abs((modeBox.y + modeBox.height / 2) - (resultBox.y + resultBox.height / 2)) <= 3)
  assert.ok(fieldBox.x >= modeBox.x + modeBox.width && Math.abs(fieldBox.y - modeBox.y) < 3)
  assert.equal(goBox.height, 38)
  assert.ok(goBox.y > consoleBox.y && goBox.y + goBox.height < consoleBox.y + consoleBox.height)
  assert.ok(fieldBox.x + fieldBox.width - (goBox.x + goBox.width) <= 8)

  const fieldStyle = await inputLocator.evaluate(el => {
    const input = getComputedStyle(el)
    const field = getComputedStyle(el.closest('.home-search-field'))
    return { fontSize: input.fontSize, radius: field.borderRadius, background: field.backgroundColor }
  })
  assert.equal(fieldStyle.fontSize, '15px')
  assert.equal(fieldStyle.radius, '27px')
  assert.equal(fieldStyle.background, 'rgb(255, 247, 229)')
  assert.equal(await page.locator('.home-search-go').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(242, 195, 93)')

  await inputLocator.focus()
  assert.equal(await page.locator('.search-mode-shortcuts').count(), 0)
  await page.waitForTimeout(180)
  assert.match(await page.locator('.home-search-field').evaluate(el => getComputedStyle(el).boxShadow), /198, 137, 34/)
  await inputLocator.fill('柠檬烯')
  await checkSuggestionWidth(page, '.home-search-suggestions')
  const camera = page.locator('.home-map-camera')
  const beforeCamera = await camera.getAttribute('transform')
  const beforeGraphCount = graphRequests.length

  await chooseMode(page, '通路检索')
  const form = page.locator('.home-pathway-form')
  await form.waitFor()
  assert.equal(await inputLocator.count(), 0)
  assert.equal(await page.locator('.home-pathway-composer, .pw-composer-title, .pw-composer-launcher').count(), 0)
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.home-result-modes')).visibility === 'hidden')
  const pathwayBand = await bandLocator.boundingBox()
  assert.ok(pathwayBand.height >= 145 && pathwayBand.height <= 175, 'Pathway band height ' + pathwayBand.height)
  const run = form.locator('.pw-run')
  assert.ok(await run.isDisabled())
  const startInput = form.locator('.pw-slot-input').nth(0)
  const endInput = form.locator('.pw-slot-input').nth(1)
  await startInput.fill('limo')
  const suggestion = page.locator('.pw-endpoint-start .pw-slot-suggestions button').first()
  await suggestion.waitFor()
  await checkSuggestionWidth(page, '.pw-slot-suggestions')
  await suggestion.click()
  assert.equal(await startInput.inputValue(), 'limonene')
  assert.equal(await page.locator('.pw-slot-suggestions').count(), 0)
  assert.ok(await run.isDisabled())
  await form.locator('.pw-swap-ends').click()
  assert.equal(await startInput.inputValue(), '')
  assert.equal(await endInput.inputValue(), 'limonene')
  await form.locator('.pw-swap-ends').click()
  assert.equal(await startInput.inputValue(), 'limonene')
  assert.equal(await endInput.inputValue(), '')
  await endInput.fill('geraniol')
  assert.ok(await run.isEnabled())
  await form.locator('.pw-add-via').click()
  await form.locator('.pw-add-via').click()
  const viaRows = form.locator('.pw-via-row')
  const viaInputs = form.locator('.pw-via-row .pw-slot-input')
  assert.equal(await viaRows.count(), 2)
  await viaInputs.nth(0).fill('alpha')
  await viaInputs.nth(1).fill('beta')
  await viaRows.nth(1).locator('.pw-via-move').first().click()
  assert.equal(await viaInputs.nth(0).inputValue(), 'beta')
  assert.equal(await viaInputs.nth(1).inputValue(), 'alpha')
  assert.ok(await viaRows.nth(0).locator('.pw-via-move').first().isDisabled())
  assert.ok(await viaRows.nth(1).locator('.pw-via-move').last().isDisabled())
  await viaRows.nth(0).locator('.pw-slot-remove').click()
  assert.equal(await viaRows.count(), 1)
  assert.equal(await viaInputs.nth(0).inputValue(), 'alpha')

  await chooseMode(page, '关键词检索')
  await inputLocator.waitFor()
  assert.equal(await inputLocator.inputValue(), '柠檬烯')
  await chooseMode(page, '通路检索')
  await form.waitFor()
  assert.equal(await startInput.inputValue(), 'limonene')
  assert.equal(await endInput.inputValue(), 'geraniol')
  assert.equal(await page.locator('.pw-via-row .pw-slot-input').inputValue(), 'alpha')
  assert.equal(graphRequests.length, beforeGraphCount, 'Mode switches reloaded the graph')
  assert.equal(await camera.getAttribute('transform'), beforeCamera)

  assert.equal(await page.locator('.home-search-collapse').count(), 0)
  assert.equal(graphRequests.length, beforeGraphCount)
  assert.equal(await camera.getAttribute('transform'), beforeCamera)
})

test('homepage search console stacks pathway inputs on mobile and stays within narrow viewports', async t => {
  const page = await newPage(t, 390)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const inputLocator = page.locator('.home-search-input')
  await inputLocator.waitFor()
  await settleSearchConsole(page)
  const fieldBox = await page.locator('.home-search-field').boundingBox()
  assert.ok(fieldBox.width <= 390 - 24 + 1 && fieldBox.width >= 390 - 24 - 2)
  assert.ok((await page.locator('.home-search-go').boundingBox()).height >= 44)
  assert.equal(await inputLocator.evaluate(el => getComputedStyle(el).fontSize), '16px')
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))

  await chooseMode(page, '通路检索')
  const form = page.locator('.home-pathway-form')
  await form.waitFor()
  const boxes = {}
  for (const [name, selector] of [
    ['modes', '.home-search-modes'], ['start', '.pw-endpoint-start'], ['swap', '.pw-swap-ends'],
    ['end', '.pw-endpoint-end'], ['add', '.pw-add-via'], ['run', '.pw-run'],
  ]) {
    boxes[name] = await page.locator(selector).boundingBox()
  }
  assert.ok(boxes.modes.y + boxes.modes.height <= boxes.start.y, 'Mode toggle must sit above Start')
  assert.ok(boxes.start.y + boxes.start.height <= boxes.swap.y, 'Swap must sit below Start')
  assert.ok(boxes.swap.y + boxes.swap.height <= boxes.end.y, 'End must sit below swap')
  assert.ok(boxes.end.y + boxes.end.height <= boxes.add.y, 'Add via must sit below End')
  assert.ok(boxes.add.y + boxes.add.height <= boxes.run.y, 'Run must sit below Add via')
  for (const selector of ['.pw-endpoint-start', '.pw-endpoint-end']) {
    const box = await page.locator(selector).boundingBox()
    assert.ok(box.width >= 390 - 24 - 2, selector + ' is not full width')
    assert.ok(box.height >= 44, selector + ' is too short for touch')
  }
  assert.ok(boxes.run.width >= 390 - 24 - 2, 'Run button is not full width')
  assert.ok(boxes.run.height >= 44)
  assert.ok(boxes.swap.height >= 44)
  assert.match(await page.locator('.pw-swap-ends svg').evaluate(el => getComputedStyle(el).transform), /matrix/)
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))

  await chooseMode(page, '关键词检索')
  await inputLocator.waitFor()
  await page.locator('.global-nav-lang-option').getByText('EN', { exact: true }).click()
  await page.setViewportSize({ width: 320, height: 844 })
  await page.waitForTimeout(200)
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  const toolbar = page.locator('.home-search-toolbar')
  assert.ok(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Search toolbar overflows at 320px')
  const modeBox = await page.locator('.home-search-modes').boundingBox()
  const resultBox = await page.locator('.home-result-modes').boundingBox()
  assert.equal(await page.locator('.home-search-collapse').count(), 0)
  assert.ok(modeBox.x + modeBox.width <= resultBox.x + 1, 'Mode buttons overlap result view at 320px')
  assert.ok(resultBox.x + resultBox.width <= 320)
  for (const button of await page.locator('.home-search-modes button, .home-result-modes button').all()) {
    assert.ok(await button.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Toolbar button text clipped at 320px: ' + await button.innerText())
  }
  await chooseMode(page, 'Pathway search')
  await form.waitFor()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  assert.ok((await page.locator('.pw-run').boundingBox()).width >= 320 - 24 - 2)
})

test('search menus support keyboard navigation, dismissal and full-width suggestions on small screens', async t => {
  const page = await newPage(t, 390)
  await page.goto('/')
  await settleSearchConsole(page)
  const mode = page.locator('.home-search-modes .search-dropdown-trigger')
  const view = page.locator('.home-result-modes .search-dropdown-trigger')
  await mode.click()
  await view.click()
  assert.equal(await mode.getAttribute('aria-expanded'), 'false')
  await page.locator('.home-search-input').fill('limo')
  assert.equal(await page.locator('.search-mode-shortcuts').isVisible(), false)
  assert.equal(await view.getAttribute('aria-expanded'), 'false')
  await checkSuggestionWidth(page, '.home-search-suggestions')
  await mode.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.locator('[role=menuitemradio]:focus').innerText(), '通路检索')
  await page.keyboard.press('Enter')
  await page.locator('.pw-endpoint-end input').fill('limo')
  await settleSearchConsole(page)
  await checkSuggestionWidth(page, '.pw-slot-suggestions')
  await chooseMode(page, 'BLAST 同源检索')
  const panel = page.locator('.search-tool-panel[open]')
  await panel.getByRole('button', { name: '检索方式 · BLAST' }).click()
  await page.keyboard.press('Escape')
  assert.ok(await panel.isVisible())
  assert.equal(await page.getByRole('menu').count(), 0)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
})

test('homepage pathway search collapses the mobile form into a compact summary', async t => {
  const page = await newPage(t, 390)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.locator('.home-search-input').waitFor()
  await chooseMode(page, '通路检索')
  const form = page.locator('.home-pathway-form')
  await form.waitFor()
  const inputs = form.locator('.pw-slot-input')
  await inputs.nth(0).fill('variecoladiene')
  await inputs.nth(1).fill('variecolin')
  await form.locator('.pw-run').click()
  const summary = page.locator('.home-search-summary')
  await summary.waitFor()
  await page.locator('.pathway-row-meta').first().waitFor()
  assert.equal(await form.count(), 0)
  assert.match(await summary.innerText(), /通路检索/)
  assert.match(await summary.innerText(), /variecoladiene → variecolin/)
  await page.waitForTimeout(300)
  assert.ok((await page.locator('.home-search-header').boundingBox()).height <= 70)
  const card = await page.locator('.pathway-result-card').boundingBox()
  const header = await page.locator('.home-search-header').boundingBox()
  assert.ok(card.y >= header.y + header.height - 1, 'Result card overlaps the collapsed header')
  await summary.click()
  await form.waitFor()
  assert.equal(await form.locator('.pw-slot-input').nth(0).inputValue(), 'variecoladiene')
  assert.equal(await form.locator('.pw-slot-input').nth(1).inputValue(), 'variecolin')
})

test('search bar keeps tool drafts, passes pasted input to the right editor and opens results', async t => {
  const page = await newPage(t, 1440)
  const submissions = []
  const key = 'AAAAAAAAAAAAAA-BBBBBBBBBB-C'
  const sequence = '>test fixture\nXXXXXXXXXXXXXXXXXXXX'
  const hit = { enzymeId: 'BL0', subjectType: 'canonical', subjectLength: 20, eValue: 0, identity: 100,
    queryCover: 100, alignmentLength: 20, bitscore: 20 }
  const row = { enzymeId: 'BL0', primaryName: 'Test record', sourceTypes: [], ecNumbers: [], reactionCount: 0 }
  await page.route('**/api/v1/**', route => {
    const req = route.request()
    const url = new URL(req.url())
    let data = { items: [], total: 0 }
    if (url.pathname.endsWith('/graph')) data = { nodes: [], edges: [], edgeGroups: [] }
    if (url.pathname.endsWith('/suggest')) data = []
    if (url.pathname.endsWith('/blast/subjects')) data = { subjects: 1 }
    if (url.pathname.endsWith('/blast/search')) {
      submissions.push(req.postDataJSON().sequence)
      data = { hits: [hit], queryLength: 20, searchedSubjects: 1, threshold: 1e-5 }
    }
    if (url.pathname.endsWith('/by-ids')) data = { items: [row], total: 1 }
    if (url.pathname.endsWith('/ketcher/search')) {
      submissions.push(url.searchParams.get('inchikey'))
      data = { compounds: [{ compoundId: 'CHEBI:1234', name: 'Test compound' }] }
    }
    return route.fulfill({ json: { success: true, data } })
  })
  const console = page.locator('.home-map-page:not(.map-hidden) .home-search-console')
  const keyword = console.locator('.home-search-input')
  const panel = page.locator('dialog.search-tool-panel[open]')
  const paste = value => keyword.evaluate((input, value) => {
    input.focus()
    input.select()
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, value)
  await page.goto('/')
  await keyword.fill('limonene')
  await paste(sequence)
  const sequenceInput = panel.locator('.blast-query-input')
  await sequenceInput.waitFor()
  assert.equal(await sequenceInput.inputValue(), sequence)
  assert.ok(await sequenceInput.evaluate(el => el === document.activeElement))
  await chooseMode(panel, '结构检索')
  await panel.locator('.structure-notation input').fill('CC')
  await chooseMode(panel, 'BLAST 同源检索')
  assert.equal(await sequenceInput.inputValue(), sequence)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await keyword.inputValue(), 'limonene')
  await chooseMode(console, '结构检索')
  assert.equal(await panel.locator('.structure-notation input').inputValue(), 'CC')
  await chooseMode(panel, '关键词检索')
  await chooseMode(console, 'BLAST 同源检索')
  assert.deepEqual(submissions, [])
  await sequenceInput.press('Control+Enter')
  await panel.locator('.blast-view-action').first().click()
  await page.waitForURL('**/search?mode=blast')
  await page.locator('.search-table-card').first().waitFor()
  assert.deepEqual(submissions, [sequence])
  await paste('InChIKey=' + key.toLowerCase())
  const notation = panel.locator('.structure-notation input')
  await notation.waitFor()
  assert.equal(await notation.inputValue(), key)
  await notation.press('Enter')
  await panel.locator('.structure-drawer-hit-transfer').click()
  await page.waitForURL(url => url.searchParams.get('q') === 'CHEBI:1234')
  assert.deepEqual(submissions, [sequence, key])
  assert.equal(await panel.count(), 0)
})

test('tool panels share the navy and gold theme and structure editor follows the language', async t => {
  const page = await newPage(t, 1440)
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    const data = path === '/api/v1/ketcher/search' ? { compounds: [], reactions: [] }
      : { nodes: [], edges: [], edgeGroups: [], subjects: 0 }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/')
  const openTool = async name => {
    await page.locator('.home-search-modes .search-dropdown-trigger').click()
    await page.locator('.home-search-modes [role="menuitemradio"]').filter({ hasText: name }).click()
  }
  await openTool('结构检索')
  const drawer = page.locator('.structure-drawer')
  await page.locator('dialog.search-tool-panel').getByRole('heading', { name: '结构检索', exact: true }).waitFor()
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
  const drawnKey = await drawer.locator('.structure-result-field strong').last().innerText()
  const notation = drawer.locator('.structure-notation input')
  await notation.fill(smiles)
  const submitted = page.waitForRequest('**/ketcher/search?*')
  await notation.press('Enter')
  assert.equal(new URL((await submitted).url()).searchParams.get('inchikey'), drawnKey)
  await drawer.locator('.structure-drawer-empty').waitFor()
  // Ketcher can serialize the re-imported molecule in a different atom order.
  const beforeClose = await page.locator('.structure-editor-block iframe').evaluate(element => element.contentWindow.ketcher.getSmiles())
  await frame.locator('[title^="打开"]').last().click()
  await frame.getByText('打开分子结构', { exact: true }).waitFor()
  await frame.getByText('从文件打开', { exact: true }).waitFor()
  await frame.locator('body').press('Escape')
  await page.locator('.structure-drawer-close').click()
  await page.locator('.global-nav-lang-option').getByText('EN', { exact: true }).click()
  await openTool('Structure search')
  await page.locator('dialog.search-tool-panel').getByRole('heading', { name: 'Structure search', exact: true }).waitFor()
  await frame.locator('[title="Clear Canvas (Ctrl+Del)"]').first().waitFor({ state: 'attached' })
  assert.equal(await page.locator('.structure-editor-block iframe').evaluate(element => element.contentWindow.ketcher.getSmiles()), beforeClose)
  await page.locator('.structure-drawer-close').click()
  await openTool('BLAST homolog search')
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
  await page.locator('.search-table-scroll').evaluate(el => { el.scrollTop = el.scrollHeight })
  await bottom()
  const numbers = bar.locator('button')
  await numbers.last().click()
  await ready(100)
  assert.equal(await page.locator('.search-table-scroll').evaluate(el => el.scrollTop), 0)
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
  await page.setViewportSize({ width: 320, height: 720 })
  await bottom()
  const input = page.locator('.search-table-search-bar input')
  await input.fill('short')
  await input.press('Enter')
  await bar.waitFor({ state: 'detached' })
  await first.filter({ hasText: /^Result 0$/ }).waitFor()
  assert.equal(await page.locator('.search-table-card').count(), 1)
  assert.equal(await bar.count(), 0)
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
  await page.locator('.search-filter-trigger').click()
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
  await page.locator('.search-filter-trigger').click()
  await menu.locator('summary').click()
  await page.waitForFunction(count => document.querySelectorAll('.search-table-org-item').length === count, organisms.size)
  assert.equal(await choice.getAttribute('aria-pressed'), 'true')
  assert.equal(await choice.locator('.search-table-org-count').innerText(), String(matched.length))
  await menu.locator('input').fill('拟南芥')
  assert.ok(await choice.isVisible())
  await menu.locator('input').press('Escape')
  assert.equal(await menu.getAttribute('open'), null)
  // 卡片只留身份信息：参考文献入口在详情页的模块栏，数量与 API 的 evidenceCount 一致。
  const count = matched[0].evidenceCount
  assert.ok(count > 0, 'sample row needs references')
  await page.locator('.search-table-card-actions button').filter({ hasText: '打开详情' }).first().click()
  await page.waitForURL('**/enzymes/' + encodeURIComponent(matched[0].enzymeId))
  const section = page.locator('#enzyme-module-references')
  await section.waitFor()
  assert.equal(await section.locator('.enzyme-reference-row').count(), count)
  await page.locator('.enzyme-module-rail button').filter({ hasText: '参考文献' }).click()
  await page.waitForFunction(() => {
    const y = document.querySelector('#enzyme-module-references')?.getBoundingClientRect().y
    return y !== undefined && y >= 0 && y < window.innerHeight
  }, undefined, { timeout: 5000 })
  assert.equal(await page.locator('.enzyme-topnav .home-search-bar, .enzyme-topnav input').count(), 0)
  const back = page.locator('.enzyme-back-button')
  await page.setViewportSize({ width: 320, height: 710 })
  await page.locator('.global-nav-lang-option').getByText('EN').click()
  assert.ok(await back.isVisible())
  assert.match((await back.innerText()).trim(), /Back|返回/)
  const backBox = await back.boundingBox()
  assert.ok(backBox.x >= 0 && backBox.x + backBox.width <= 320)
  const stickyQueue = page.locator('.enzyme-topnav-slot button[aria-pressed]')
  await stickyQueue.click()
  assert.equal(await page.locator('.detail-hero-actions button[aria-pressed]').getAttribute('aria-pressed'), 'true')
  await page.locator('.operation-feedback-action').click()
  assert.equal(await stickyQueue.getAttribute('aria-pressed'), 'false')
  const identity = page.locator('.enzyme-record-context strong')
  assert.ok(await identity.evaluate(el => el.clientWidth >= el.scrollWidth))
  assert.ok((await page.locator('.enzyme-topnav').boundingBox()).height <= 60)
  await back.click()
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
  assert.match(await card.innerText(), /Sample record/)
  assert.match(await card.innerText(), /TEST/)
  const actions = card.locator('.search-table-card-actions')
  assert.deepEqual((await actions.getByRole('button').allInnerTexts()).map(label => label.trim()), ['加入对比', '打开详情'])
  assert.doesNotMatch(await card.innerText(), /参考文献|待审核|正式收录|DeepSolNet/)
  await page.locator('.search-filter-trigger').click()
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
    const result = await request.get('/api/v1/search/table' + path, { timeout: reviewTimeout })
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

test('scoped graph fills narrow screens and survives navigation without a footer', async t => {
  const page = await newPage(t)
  await page.goto('/?q=' + encodeURIComponent(query))
  const scope = page.locator('.home-scope-feedback')
  await scope.waitFor()
  const input = page.locator('.home-search-input')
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
      assert.equal(await page.locator('.map-footer-stats').count(), 0)
      if (width <= 390) {
        await page.waitForFunction(() => {
          const status = document.querySelector('.home-scope-feedback').getBoundingClientRect()
          const overview = document.querySelector('.atlas-overview')
          const box = overview.getBoundingClientRect()
          return box.y > status.bottom && overview.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
        })
        await page.locator('.database-assistant-trigger').click({ trial: true })
        await page.locator('.home-sidebar-reopen').click()
        await page.locator('.graph-filter-sidebar:not(.is-collapsed)').waitFor()
        await page.locator('.home-export-pill > button').click({ trial: true })
        await page.locator('.home-sidebar-collapse').click()
      }
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    }
  }
  await page.locator('.global-nav-downloads').click()
  await page.waitForURL('**/downloads')
  await page.goBack()
  await scope.waitFor()
  assert.equal(await input.inputValue(), query)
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


test('named export templates restore the format and fields independently for enzymes and pathways', async t => {
  const page = await newPage(t, 1366)
  const button = name => page.getByRole('button', { name, exact: true })
  const save = button('保存模板')
  const templates = button('应用模板')
  const input = page.getByPlaceholder('模板名称')
  const fields = page.locator('.downloads-field-item input')
  await page.goto('/downloads')
  await button('FASTA').click()
  await fields.first().uncheck()
  await save.click()
  await input.fill('   ')
  assert.ok(await button('保存').isDisabled())
  await input.fill('我的序列')
  await button('保存').click()
  await fields.first().check()
  await page.locator('.downloads-tab').last().click()
  await templates.click()
  assert.equal(await button('应用').count(), 0)
  await page.keyboard.press('Escape')
  await save.click()
  await input.fill('我的通路')
  await button('保存').click()
  await page.reload()
  await button('CSV').waitFor()
  await templates.click()
  await button('应用').click()
  assert.equal(await button('FASTA').getAttribute('aria-pressed'), 'true')
  assert.equal(await fields.first().isChecked(), false)
  assert.equal(await fields.nth(1).isChecked(), true)
  await button('TSV').click()
  await save.click()
  await input.fill('我的序列')
  await button('覆盖模板').click()
  await templates.click()
  assert.equal(await button('应用').count(), 1)
  await button('删除模板“我的序列”').click()
  await page.locator('.download-confirm').getByRole('button', { name: '删除', exact: true }).click()
  await page.getByText('暂无模板。').waitFor()
})

test('named export templates prevent duplicate settings and allow renaming without changing fields', async t => {
  const page = await newPage(t, 390)
  const button = name => page.getByRole('button', { name, exact: true })
  const save = button('保存模板')
  const apply = button('应用模板')
  const confirm = button('保存')
  const input = page.getByPlaceholder('模板名称')
  const active = page.locator('.download-template-selected')
  const row = name => page.locator('.download-tool-list article').filter({ hasText: name })
  await page.goto('/downloads')
  await button('CSV').waitFor()
  await save.click()
  await input.fill('默认列')
  await confirm.click()
  assert.ok(await save.isDisabled())
  await button('TSV').click()
  assert.ok(await save.isEnabled())
  await save.click()
  await input.fill('制表符')
  await confirm.click()
  await button('CSV').click()
  assert.equal(await active.innerText(), '默认列')
  assert.ok(await save.isDisabled())
  await apply.click()
  await row('默认列').getByText('重命名').click()
  assert.equal(await input.inputValue(), '默认列')
  assert.ok(await confirm.isDisabled())
  await input.fill('   ')
  assert.ok(await confirm.isDisabled())
  await input.fill(' 制表符 ')
  assert.ok(await confirm.isDisabled())
  await page.locator('dialog [role=alert]').waitFor()
  await input.fill(' 常用列 ')
  await confirm.click()
  await row('常用列').waitFor()
  assert.equal(await row('默认列').count(), 0)
  await page.keyboard.press('Escape')
  assert.equal(await active.innerText(), '常用列')
  assert.ok(await save.isDisabled())
  await page.reload()
  await active.waitFor()
  assert.equal(await active.innerText(), '常用列')
  assert.ok(await save.isDisabled())
  await page.locator('.downloads-field-item input').first().click()
  assert.ok(await save.isEnabled())
  await apply.click()
  await row('常用列').getByText('应用', { exact: true }).click()
  assert.ok(await save.isDisabled())
  await apply.click()
  await button('删除模板“常用列”').click()
  await page.locator('.download-confirm').getByRole('button', { name: '删除', exact: true }).click()
  await page.keyboard.press('Escape')
  assert.ok(await save.isEnabled())
})

test('download history keeps successful files, retries original links and clears separately from the queue', async t => {
  const page = await newPage(t)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.addInitScript(() => {
    const record = { id: 'sample', name: 'Sample', kind: 'enzyme', subtitle: '', description: '', fields: [], tags: [], related: [] }
    localStorage.setItem('terpene-atlas:v1:queuedEntities', JSON.stringify({ sample: record }))
    localStorage.setItem('terpene-atlas:v1:downloadedIds', '["sample"]')
  })
  let builds = 0
  let expired = false
  await page.route('**/download/files', route => {
    if (++builds === 1) return route.fulfill({ status: 400, json: { detail: 'Test error' } })
    return route.fulfill({ json: { success: true, data: {
      fileUrl: '/api/v1/downloads/sample.csv', status: 'ready', stats: { enzyme_rows: 1 }, unknownFields: [],
    } } })
  })
  await page.route('**/downloads/sample.csv', route => route.fulfill({
    status: expired ? 404 : 200, contentType: 'text/csv', body: 'sample',
  }))
  await page.goto('/downloads')
  const submit = page.locator('.download-submit-pill')
  const fields = page.locator('.downloads-edit-fields')
  await fields.waitFor()
  assert.equal(await fields.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('.downloads-main .search-pagination').count(), 0)
  assert.match(await submit.innerText(), /CSV/)
  const box = await submit.boundingBox()
  assert.ok(box.y + box.height <= page.viewportSize().height)
  await page.locator('.downloads-template-toggle').click()
  await page.locator('.download-template-trigger').last().click({ trial: true })
  await page.locator('.downloads-template-toggle').click()
  await fields.click()
  await page.locator('.downloads-column-quick button').last().click()
  assert.ok(await submit.isDisabled())
  await page.locator('.downloads-column-quick button').first().click()
  await fields.click()
  await submit.click()
  await page.getByText('Test error').waitFor()
  await button('下载历史').click()
  await page.getByText('暂无下载记录。').waitFor()
  await page.keyboard.press('Escape')
  await Promise.all([page.waitForEvent('download'), submit.click()])
  // 导出成功后这批数据自己离开待下载清单；撤销把它原样放回，
  // 后面「清空历史不动队列」的断言才有队列可查。
  await page.getByText('已导出 1 条，并从待下载清单移除').waitFor()
  assert.equal(await page.locator('.download-row-enzyme').count(), 0)
  await page.locator('.downloads-list-actions').getByText('撤销', { exact: true }).click()
  await page.locator('.download-row-enzyme').waitFor()
  await page.reload()
  await button('下载历史').click()
  const [download] = await Promise.all([page.waitForEvent('download'), button('再次下载').click()])
  assert.equal(download.suggestedFilename(), 'sample.csv')
  assert.equal(builds, 2)
  expired = true
  await button('再次下载').click()
  await page.getByText('文件已失效，请重新导出。').waitFor()
  await button('清空历史').click()
  await page.locator('.download-confirm').getByRole('button', { name: '清空历史', exact: true }).click()
  await page.getByText('暂无下载记录。').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.download-row-enzyme').count(), 1)
})

test('download history merges or replaces exported items and supports undo across both categories', async t => {
  const page = await newPage(t, 1366)
  const button = name => page.getByRole('button', { name, exact: true })
  const tabs = page.locator('.downloads-tab')
  const submit = page.locator('.download-submit-pill')
  await page.addInitScript(() => {
    if (localStorage.getItem('terpene-atlas:v1:queuedEntities')) return
    const base = { subtitle: '', description: '', tags: [], fields: [], related: [] }
    const records = {
      e: { ...base, id: 'e', kind: 'enzyme', name: 'Enzyme A' },
      p: { ...base, id: 'p', kind: 'pathway', name: 'Route A', pathway: {
        startId: 'a', endId: 'b', compoundIds: ['a', 'b'], compoundNames: ['A', 'B'], stepCount: 1,
        enzymesByStep: [{ step: 1, sourceId: 'a', sourceName: 'A', targetId: 'b', targetName: 'B',
          enzymes: [{ enzymeId: 'picked', name: 'Selected enzyme' }] }],
      } },
    }
    localStorage.setItem('terpene-atlas:v1:queuedEntities', JSON.stringify(records))
    localStorage.setItem('terpene-atlas:v1:downloadedIds', JSON.stringify(Object.keys(records)))
  })
  await page.route('**/download/files', route => {
    const { downloadType, format } = route.request().postDataJSON()
    return route.fulfill({ json: { success: true, data: {
      status: 'ready', fileUrl: '/api/v1/downloads/' + downloadType + '.' + format,
      stats: { enzyme_rows: 1 }, unknownFields: [],
    } } })
  })
  await page.route('**/api/v1/downloads/*', route => route.fulfill({ body: 'export' }))
  await page.goto('/downloads')
  await Promise.all([page.waitForEvent('download'), submit.click()])
  // 导出成功即离开清单：酶先走一遍撤销，通路那次的压缩包连酶表一起打包，
  // 所以两条数据一起离开，历史里的这条快照也一起把它们存住。
  await page.getByText('已导出 1 条，并从待下载清单移除').waitFor()
  await page.locator('.downloads-list-actions').getByText('撤销', { exact: true }).click()
  await page.locator('.download-row-enzyme').waitFor()
  await tabs.last().click()
  await Promise.all([page.waitForEvent('download'), submit.click()])
  await page.getByText('已导出 2 条，并从待下载清单移除').waitFor()
  await tabs.first().click()
  await page.reload()
  await button('下载历史').click()
  await button('加入下载队列').first().click()
  // 自选酶清单默认收起，先点向下箭头展开再断言酶 chip。
  await page.locator('.downloads-pw-enzyme-toggle').click()
  await page.locator('.downloads-pw-enzyme-chip').getByText('Selected enzyme').waitFor()
  assert.match(await tabs.first().innerText(), /1/)
  // 恢复落在通路页，切回酶页清空当前分类：只清这一类，通路那条留着。
  await tabs.first().click()
  await button('清空当前分类').click()
  assert.match(await tabs.first().innerText(), /0/)
  assert.match(await tabs.last().innerText(), /1/)
  await button('下载历史').click()
  // 覆盖前先在应用内确认框里取消一次：队列必须纹丝不动。
  const ask = page.locator('.download-confirm')
  await button('覆盖下载队列').last().click()
  await ask.waitFor()
  assert.match(await ask.innerText(), /确定用这次导出的 1 条记录覆盖当前队列吗/)
  await ask.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await ask.count(), 0)
  assert.match(await tabs.last().innerText(), /1/)
  await button('覆盖下载队列').last().click()
  await ask.getByRole('button', { name: '覆盖队列', exact: true }).click()
  await page.locator('.download-row-enzyme').waitFor()
  assert.match(await tabs.last().innerText(), /0/)
  await page.locator('.downloads-list-actions').getByText('撤销', { exact: true }).click()
  assert.match(await tabs.last().innerText(), /1/)
  await button('下载历史').click()
  await button('清空历史').click({ trial: true })
  await button('清空历史').click()
  await ask.getByRole('button', { name: '清空历史', exact: true }).click()
  await page.getByText('暂无下载记录。').waitFor()
  assert.equal(await page.evaluate(() => new Promise(resolve => {
    const open = indexedDB.open('terpene-atlas-downloads')
    open.onsuccess = () => {
      const count = open.result.transaction('queues').objectStore('queues').count()
      count.onsuccess = () => { open.result.close(); resolve(count.result) }
    }
  })), 0)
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

test('returning from a record keeps both pathway picks, the active step and the camera', async t => {
  const page = await newPage(t, 1366)
  const graphReads = []
  page.on('request', request => {
    if (/\/api\/v1\/(graph\?|search\/pathways)/.test(request.url())) graphReads.push(request.url())
  })
  await page.goto('/?mode=pathway&start=CHEBI:57907&end=variecolin')
  await page.locator('.pathway-card-main').first().click()
  await page.locator('.pw-detail-download').click()
  const chips = page.locator('.pw-drawer-chip')
  const choice = page.locator('.pw-drawer-candidate input').first()
  await choice.check()
  await chips.nth(1).click()
  await choice.check()
  await page.locator('.graph-zoom-controls button').first().click()
  const camera = page.locator('.home-map-camera')
  const transform = await camera.getAttribute('transform')
  const route = page.url()
  const reads = graphReads.length
  await page.locator('.pw-drawer-candidate-open').first().click()
  await page.locator('.enzyme-detail-page').waitFor()
  await page.locator('.enzyme-back-button').click()
  await page.waitForURL(route)
  await page.locator('.pw-enzyme-drawer').waitFor()
  assert.equal(await page.locator('.home-map-node-dot').count(), 3)
  assert.equal(await page.locator('.pw-drawer-chip.is-done').count(), 2)
  assert.equal(await chips.nth(1).getAttribute('aria-selected'), 'true')
  assert.equal(await choice.isChecked(), true)
  assert.equal(await camera.getAttribute('transform'), transform)
  assert.equal(graphReads.length, reads)
  await chips.first().click()
  assert.equal(await choice.isChecked(), true)
  await page.locator('.pw-drawer-add').click()
  assert.equal(await page.locator('.global-nav-downloads-badge').innerText(), '1')
})

test('library preserves page size, page, table scroll and selections on both Back actions', async t => {
  const page = await newPage(t, 1024)
  await page.goto('/search?q=' + encodeURIComponent(query))
  const size = page.locator('.search-page-info input')
  await size.fill('30')
  await size.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('.search-table-card').length === 30)
  await chooseView(page, '列表')
  const rows = page.locator('.search-results-table tbody tr')
  await rows.first().locator('input').check()
  const pager = page.locator('.search-pagination')
  const second = page.waitForResponse(r => r.url().includes('/search/table?') && new URL(r.url()).searchParams.get('offset') === '30')
  await pager.locator('button').last().click()
  await second
  await page.locator('.search-pagination[aria-busy=false]').waitFor()
  await rows.nth(17).locator('input').check()
  const scroll = page.locator('.search-table-scroll')
  const position = () => scroll.evaluate(el => [el.scrollTop, el.scrollLeft])
  const link = rows.nth(17).locator('.search-table-name-link')
  await link.scrollIntoViewIfNeeded()
  const before = await position()
  assert.ok(before[0] > 0)
  for (const browserBack of [true, false]) {
    await link.click()
    await page.locator('.enzyme-detail-page').waitFor()
    if (browserBack) await page.goBack()
    else await page.locator('.enzyme-back-button').click()
    await rows.nth(17).waitFor()
    assert.deepEqual(await position(), before)
    assert.equal(await size.inputValue(), '30')
    assert.equal(await pager.locator('[aria-current=page]').innerText(), '2')
    assert.match(await page.locator('.search-table-batch-count').innerText(), /2/)
    assert.equal(await rows.nth(17).locator('input').isChecked(), true)
    assert.equal(await page.locator('.search-table-search-bar input').inputValue(), query)
  }
  await pager.locator('button').first().click()
  await page.locator('tbody tr:first-child input:checked').waitFor()
})

test('enzyme ID searches honor matching and conflicting scopes and source filters', async t => {
  const { request } = await newPage(t)
  for (const id of ['ENZ000982', 'ENZ000744']) {
    for (const [source, expected] of [['swiss_prot', 1], ['trembl', 0]]) {
      const params = new URLSearchParams({ q: id, display_source_types: source })
      const response = await request.get('/api/v1/search/table?' + params)
      const { data } = await response.json()
      assert.equal(data.total, expected)
      assert.deepEqual(data.items.map(item => item.enzymeId), expected ? [id] : [])
      const counts = await (await request.get('/api/v1/search/table/organisms?' + params)).json()
      assert.equal(Object.values(counts.data).reduce((sum, count) => sum + count, 0), expected)
    }
  }
  const conflict = await request.get('/api/v1/search/table?q=ENZ000982&source_types=trembl&display_source_types=swiss_prot')
  assert.equal((await conflict.json()).data.total, 0)
})

test('library filters switch with a single click on desktop and mobile', async t => {
  const page = await newPage(t, 1366)
  await page.goto('/search?q=ENZ000982')
  await page.locator('.search-table-card').waitFor()
  const filters = page.locator('#table-filters details')
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await page.locator('.search-filter-trigger').click()
    for (const index of [0, 1, 2, 0]) {
      await filters.nth(index).locator('summary').click()
      assert.deepEqual(await filters.evaluateAll(list => list.map(item => item.open)), [0, 1, 2].map(i => i === index))
    }
    await page.locator('.search-table-summary').click({ position: { x: 6, y: 6 } })
    await page.locator('#table-filters').waitFor({ state: 'hidden' })
  }
})

test('library assistant leaves results visible and short windows keep usable rows and controls', async t => {
  const page = await newPage(t, 1366)
  await page.goto('/search?q=' + encodeURIComponent(query))
  await page.locator('.search-table-card').first().waitFor()
  await chooseView(page, '列表')
  await page.locator('tbody tr input').first().check()
  for (const [width, height] of [[1366, 768], [1440, 900], [1024, 768], [844, 390], [667, 375], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.locator('.search-table-stage').evaluate(el => el.scrollTo(0, 0))
    await settleSearchConsole(page)
    const trigger = page.locator('.database-assistant-trigger')
    const button = await trigger.boundingBox()
    const results = await page.locator('.search-table-scroll').boundingBox()
    const header = await page.locator('thead').boundingBox()
    assert.ok(button.x >= 0 && button.x + button.width <= width && button.y + button.height <= results.y)
    assert.ok(results.height >= header.height + 100, 'Insufficient row space at ' + width)
    await trigger.click({ trial: true })
    await page.locator('.search-table-batch-add').click({ trial: true })
    await page.locator('tbody tr:first-child .st-actions button').first().click({ trial: true })
    await page.locator('.search-pagination input').click({ trial: true })
  }
  await page.locator('.database-assistant-trigger').click()
  await page.locator('.database-assistant-header').getByRole('button', { name: '关闭助手' }).click()
})

test('missing records offer recovery without empty modules and network errors allow retry', async t => {
  const page = await newPage(t)
  await page.goto('/enzymes/ENZ9999999')
  const status = page.locator('.enzyme-detail-state')
  await status.getByText('未找到酶记录').waitFor()
  assert.match(await status.innerText(), /ENZ9999999/)
  assert.equal(await page.locator('.enzyme-module-rail').count(), 0)
  await status.getByText('前往检索库').click()
  await page.waitForURL('**/search')
  const detailApi = '**/api/v1/enzymes/ENZ000744'
  await page.route(detailApi, route => route.fulfill({ status: 503 }))
  await page.goto('/enzymes/ENZ000744')
  await status.getByText('暂时无法加载酶详情').waitFor()
  await page.unroute(detailApi)
  await status.getByRole('button', { name: '重试' }).click()
  await page.locator('.detail-facts').waitFor()
})
