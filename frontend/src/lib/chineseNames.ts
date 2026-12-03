import catalog from '../../../backend/app/data/chinese_names.json'

type NameEntry = { english: string; zh: string; aliases: string[] }

export function compoundChineseName(name: string): string | undefined {
  const normalized = name.toLowerCase().replace(/^(?:\([^()]+\)-)+/, '')
  return catalog.compounds.find((entry) => entry.english === normalized)?.zh
}

export function compoundSearchNames(name: string): string[] {
  const chinese = compoundChineseName(name)
  const entry = catalog.compounds.find((item) => item.zh === chinese)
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
