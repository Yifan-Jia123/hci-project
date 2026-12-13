import catalog from '../../../backend/app/data/chinese_names.json'

type NameEntry = { english: string; zh: string; aliases: string[] }

export function compoundChineseName(name: string): string | undefined {
  const normalized = name.toLowerCase().replace(/^(?:\([^()]+\)-)+/, '')
  const base = normalized.replace(/\(\d*[-+]\)$/, '')
  const entry = catalog.compounds.find((item) => item.english === base)
  return entry ? name.replace(new RegExp(entry.english, 'i'), entry.zh) : undefined
}

export function compoundSearchNames(name: string): string[] {
  const chinese = compoundChineseName(name)
  const entry = catalog.compounds.find((item) => chinese?.includes(item.zh))
  return entry ? [entry.zh, ...entry.aliases] : []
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

export function displayName(name: string, order: DisplayOrder, organism = false) {
  if (order === 'original') return name
  const translated = organism ? organismEntry(name)?.zh : compoundChineseName(name)
  if (!translated) return name
  return order === 'zh' ? translated + ' · ' + name : name + ' · ' + translated
}

export function normalizeLookup(value: string) {
  const clean = value.trim().replace(/：/g, ':').replace(/^(rhea|chebi)\s*:\s*/i, '$1:')
  const aliases: Record<string, string> = { GPP: 'geranyl diphosphate', FPP: 'farnesyl diphosphate', GGPP: 'geranylgeranyl diphosphate' }
  return aliases[clean.toUpperCase()] ?? clean.replace(/([αβγδ])[-\s]?/gi, (_, token: string) =>
    ['alpha', 'beta', 'gamma', 'delta']['αβγδ'.indexOf(token.toLowerCase())] + '-')
}
