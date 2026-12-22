import assert from 'node:assert/strict'
import test from 'node:test'
import { assistantShortcuts } from '../src/lib/assistantShortcuts.ts'
import { pathCommand } from '../src/lib/assistantPathway.ts'
import { queuePlan } from '../src/lib/assistantQueue.ts'

const actions = (context, zh = true, queued = false, undo = false) =>
  assistantShortcuts({ queueCount: 0, ...context }, zh, context.page === 'enzyme' ? 'ENZ001' : undefined, queued, undo)

test('empty list never suggests clearing, and queued records are not offered again', () => {
  assert.ok(actions({ page: 'downloads' }).every(a => a.kind === 'draft'))
  assert.ok(actions({ page: 'downloads' }, true, false, true).some(a => a.label.includes('撤销')))
  const enzyme = { page: 'enzyme', savedRoute: 'A → B' }
  assert.equal(actions(enzyme)[0].label, '加入清单')
  assert.equal(actions(enzyme, true, true)[0].label, '查看清单')
  assert.ok(actions(enzyme).some(a => a.kind === 'return'))
})

test('shortcuts match map state and existing bilingual commands', () => {
  const route = { routeCount: 3, routeNumber: 1, route: 'A → B → C', steps: 2 }
  for (const zh of [true, false]) {
    for (const graph of [route, { ...route, detailOpen: true }, { ...route, zoomedStep: true, step: 1 }, { tracing: true }, { routeCount: 2 }]) {
      const buttons = actions({ page: 'home', graph }, zh)
      for (const button of buttons.filter(a => a.kind === 'path')) assert.ok(pathCommand(button.prompt), button.prompt)
      if (graph.tracing) assert.equal(buttons.length, 1)
      if (graph.detailOpen) assert.ok(buttons.some(a => pathCommand(a.prompt)?.kind === 'back'))
    }
    const context = { page: 'search', library: { checkedCount: 2, checked: ['ENZ001','ENZ002'], total: 2, visibleIds: [] } }
    const [batch] = actions(context, zh)
    const plan = queuePlan(batch.prompt, context, undefined, [], [], [])
    assert.deepEqual(plan.ids, context.library.checked)
    assert.equal(plan.direct, false)
  }
})
