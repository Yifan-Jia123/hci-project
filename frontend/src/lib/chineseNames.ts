import catalog from '../../../backend/app/data/chinese_names.json'

type NameEntry = { english: string; zh: string; aliases: string[] }

const compoundsById = new Map(catalog.compounds.map(entry => [entry.id, entry]))

export function compoundSearchNames(id: string) {
  const entry = compoundsById.get(id.toUpperCase())
  return entry ? [entry.english, entry.zh, ...entry.aliases].filter(Boolean) : []
}

function organismEntry(name: string): NameEntry | undefined {
  const normalized = name.toLowerCase()
  return catalog.organisms.find((entry) => normalized === entry.english.toLowerCase()
    || normalized.startsWith(`${entry.english.toLowerCase()} `))
}

export function organismLabel(name: string, lang: string): string {
  const entry = lang === 'zh' ? organismEntry(name) : undefined
  return entry ? `${entry.zh} · ${name}` : name
}

export function organismMatches(name: string, query: string): boolean {
  const entry = organismEntry(name)
  return [name, entry?.zh, ...(entry?.aliases ?? [])].some((value) => value?.toLowerCase().includes(query.trim().toLowerCase()))
}

export type DisplayOrder = 'zh' | 'en' | 'original'

export function displayName(name: string, order: DisplayOrder, organism = false, id = '') {
  if (order === 'original') return name
  const translated = organism ? organismEntry(name)?.zh : compoundsById.get(id.toUpperCase())?.zh
  if (!translated) return name
  return order === 'zh' ? translated + ' · ' + name : name + ' · ' + translated
}

export function normalizeLookup(value: string) {
  const clean = value.trim().replace(/：/g, ':').replace(/^(rhea|chebi)\s*:\s*/i, '$1:')
  if (/[\u3400-\u9fff]/.test(clean)) return clean
  return clean.replace(/([αβγδ])[-\s]?/gi, (_, token: string) =>
    ['alpha', 'beta', 'gamma', 'delta']['αβγδ'.indexOf(token.toLowerCase())] + '-')
}
