import type { TableEnzymeRow } from '../api'

/** One table row rendered on the search results page — either a keyword hit or
 *  a BLAST hit (the latter merges the rich enzyme row with per-subject metrics). */
export type DisplayRow = TableEnzymeRow & {
  blastHit?: {
    rank: number
    eValue: number
    identity: number
    queryCover: number
    alignmentLength: number
    bitscore: number
    subjectType: 'canonical' | 'isoform'
    isoformId?: string | null
    subjectLength: number
  }
}

export function displayRowKey(row: DisplayRow) {
  return `${row.enzymeId}:${row.blastHit ? row.blastHit.rank : 'row'}`
}

export function formatEValue(value: number): string {
  if (value === 0) return '0'
  if (value >= 0.01) return value.toFixed(3)
  return value.toExponential(2)
}

/** EC strings that are only placeholders ("--", "-") are not real EC numbers. */
export function isEcPlaceholder(ec: string) {
  return /^-+$/.test(ec.trim())
}

export function presentEcNumbers(row: Pick<TableEnzymeRow, 'ecNumbers'>) {
  return (row.ecNumbers || []).filter((ec) => ec && !isEcPlaceholder(ec))
}
