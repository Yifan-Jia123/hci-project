import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { matchingOrganisms, mergeFilters, parseSearch } from '../src/lib/assistantSearch.ts'

const { organisms } = JSON.parse(readFileSync(new URL('../../backend/app/data/chinese_names.json', import.meta.url), 'utf8'))
const parse = text => parseSearch(text, organisms)

test('the library supports a new query and subsequent independent filters', () => {
  const initial = parse('在检索库搜索 limonene synthase，只显示 Swiss-Prot 来源的')
  assert.deepEqual(initial, { query: 'limonene synthase', sources: ['swiss_prot'] })
  const species = parse('帮我看看当前检索结果里有哪些来自人参的记录')
  assert.deepEqual(species, { organisms: ['Panax ginseng'] })
  let filters = mergeFilters(mergeFilters(undefined, initial), species)
  filters = mergeFilters(filters, parse('只显示 EC 4.2.3'))
  assert.deepEqual(filters, { sources: ['swiss_prot'], organisms: ['Panax ginseng'], ec: ['4.2.3'] })
  filters = mergeFilters(filters, parse('追加 TrEMBL'))
  assert.deepEqual(filters.sources, ['swiss_prot', 'trembl'])
  filters = mergeFilters(filters, parse('取消物种筛选'))
  assert.deepEqual(filters.organisms, [])
  assert.deepEqual(filters.ec, ['4.2.3'])
  assert.deepEqual(mergeFilters(filters, parse('重置筛选')), { sources: [], organisms: [], ec: [] })
})

test('Chinese aliases and Latin organism names resolve to database spelling', () => {
  assert.deepEqual(parse('只显示来自拟南芥的记录'), { organisms: ['Arabidopsis thaliana'] })
  assert.deepEqual(parse('Filter by species Arabidopsis thaliana'), { organisms: ['Arabidopsis thaliana'] })
  assert.deepEqual(parse('Search for limonene synthase in the library'), { query: 'limonene synthase' })
  const names = ['Panax ginseng (Ginseng)', 'Panax ginseng strain A']
  assert.deepEqual(matchingOrganisms(names, 'panax ginseng'), names)
  assert.deepEqual(matchingOrganisms(names, 'panax ginseng strain a'), [names[1]])
  assert.deepEqual(matchingOrganisms(names, 'Panax gin'), [])
})

test('invalid EC prefixes and unsupported filters cannot silently change the query', () => {
  for (const q of ['仅显示 EC 4..2', '筛选 EC 1.2.3.4.5', '只显示 EC 1.2a', '只显示评分高的']) {
    assert.equal(parse(q)?.invalid, true, q)
  }
})

test('ordinary questions, navigation and queue commands stay on their original handlers', () => {
  for (const q of ['查找 limonene synthase', '这个酶来自人参吗？', '第二个来自什么物种？', '当前页第一条的物种是什么？',
    '请概括当前检索词、筛选条件和结果数量。', '从 A 到 B 有通路吗？', '把勾选的酶加入清单', '清空待下载清单']) {
    assert.equal(parse(q), undefined, q)
  }
})
