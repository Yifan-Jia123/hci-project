import { SearchConsole, type SearchToolRequest } from './components/SearchConsole'
import { graphFocus } from './lib/graphFocus'
import { ResultPagination, useLocalPagination } from './components/ResultPagination'
import { AssistantTrigger } from './components/DatabaseAssistant'
import { GraphExportDialog } from './components/GraphExportDialog'
import { ResultViewSwitch } from './components/ResultViewSwitch'
import { useWorkspace } from './lib/workspace'
import { useTheme } from './lib/theme'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  Dna,
  Download,
  ExternalLink,
  Globe,
  Layers,
  ListPlus,
  Link2,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Route,
  Search,
  Share2,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import {
  ApiError,
  enzymeDetailQueueEntity,
  loadExpandedEdgeGroup,
  loadEnzymeDetail,
  loadGraphForEnzymes,
  loadHomeGraph,
  loadMetadataFilters,
  mapScopeSearch,
  runPathwaySearch as runPathwaySearchApi,
  searchApiEntries,
  suggestCompounds,
  type BlastHit,
  type BlastSession,
  type CompoundSuggestion,
  type EnzymeDetailData,
  type EnzymeEvidenceDetail,
  type EnzymeSequenceLink,
  type HomeGraphCompound,
  type HomeGraphData,
  type HomeGraphEdge,
  type HomeGraphEdgeGroup,
  type HomeGraphEdgeGroupItem,
  type HomePathwayCard,
  type AssistantGraph,
} from './api'

import { reviewStatusLabel, sourceLabel, sourceOptionsFromUnits } from './lib/sourceLabels'
import type { Entity, EntityKind, PathwayEnzymeChoice, PathwayQueueStep } from './types'
import type { MapSearchRoute } from './lib/routes'
import type { PathTask } from './lib/assistantPathway'
import { useLang, useT } from './lib/i18n'
import { GraphLoader, NodeLinkSpin } from './components/GraphLoader'
import { displayName, normalizeLookup, type DisplayOrder, compoundSearchNames, organismMatches } from './lib/chineseNames'
import organismDomainData from './lib/organism-domains.json'

// UniProt taxonomy IDs 2 and 2157 (Bacteria and Archaea), and 2759 (Eukaryota).
const ORGANISM_DOMAINS = new Map(Object.entries(organismDomainData))
const ORGANISM_DOMAIN_OPTIONS = [
  ['prokaryote', 'Prokaryotes'],
  ['eukaryote', 'Eukaryotes'],
  ['unknown', 'Other organism classifications'],
] as const
type OrganismDomain = typeof ORGANISM_DOMAIN_OPTIONS[number][0]

const atlasTerms = [
  ['EC', '按催化反应分类的酶学编号。同一个编号可对应多种蛋白质。', 'A classification of enzyme activity shared by proteins that catalyse the same reaction.'],
  ['RHEA', '生化反应数据库的记录编号。可直接搜索 RHEA:54512。', 'A biochemical reaction identifier. Try RHEA:54512.'],
  ['ChEBI', '化学实体数据库编号，可用于区分结构或电荷状态。', 'A chemical entity identifier that can distinguish structures and charge states.'],
  ['SMILES', '用字符串表示分子的原子和连接关系。', 'A text representation of molecular structure.'],
  ['Swiss-Prot / TrEMBL', 'UniProt 中的人工审核记录与尚未人工审核的记录。', 'Reviewed and unreviewed UniProt entries, respectively.'],
  ['DeepSolNet', '0 到 1 的模型参考分，供筛选使用；膜蛋白不受分数阈值限制。实际溶解度仍需实验依据。', 'A model score from 0 to 1 used for filtering; membrane proteins are exempt from the threshold. Experimental evidence is still needed for actual solubility.'],
  ['E-value', '在同样大小的数据库中随机得到同等或更好比对结果的预期次数。越小通常越显著。', 'Expected number of chance matches this good or better. Lower values usually indicate stronger significance.'],
] as const

function TermHelp({ term }: { term: string }) {
  const { lang } = useLang()
  const entry = atlasTerms.find(([key]) => key === term)
  if (!entry) return null
  return <span className="atlas-term"><button type="button" aria-label={term + (lang === 'zh' ? ' 释义' : ' definition')}>?</button>
    <span role="tooltip">{lang === 'zh' ? entry[1] : entry[2]}</span></span>
}

const HOME_EXPANSION_LIMIT = 36
const HOME_INITIAL_ZOOM = 1.5
const HOME_VIEWBOX_WIDTH = 100
const HOME_VIEWBOX_HEIGHT = 118
const HOME_LAYOUT_BASE_SCALE = 3.2
const HOME_LAYOUT_MARGIN = 12
const HOME_LAYOUT_REFERENCE_COUNT = 120
/** 搜到的那个化合物在图上的放大倍数。要一眼认出「我搜的是它」，又不能压到邻居：
 *  最大 `nodeSize`(2.8) 下直径 8.96，仍在最密排布的最小间距 10 之内。 */
const SEARCH_ANCHOR_SCALE = 1.6

/** The box the laid-out map fills, sized to hold `nodeCount` compounds at a constant
 * density.
 *
 * Area is what buys separation: hex packing puts the densest uniform gap at
 * sqrt(area / (n * sqrt(3)/2)), so scaling both sides by sqrt(n / reference) holds
 * that gap steady instead of letting it collapse as the map grows. At the usual ~120
 * compounds the factor is exactly 1, so that map is byte-for-byte what it always was;
 * at the whole ~730-compound graph it is 2.47x.
 *
 * Growing the box does not shrink the drawing. Nothing fits the box to the viewport:
 * the box maps to the screen at a fixed scale (zoomScale 1.5 by default), so a larger
 * box simply means a larger, pannable canvas. That is already how the map works — the
 * box is 2.8x the viewBox — and it is why the pan and zoom controls earn their place.
 *
 * Measured at 730 compounds against the un-grown box: gaps hold at 13.51 instead of
 * being forced down to 5.67, and edge crossings drop 22518 -> 17025, because the force
 * pass finally has room to untangle instead of packing everything against the clamp.
 *
 * At 300 compounds the base scale is the one lever here that moves crossings
 * MONOTONICALLY, which is why it is the one worth turning. Measured, with every other
 * constant held:
 *
 *   base scale   2.8    3.5    4.0    5.0    6.0    8.0
 *   crossings    174    140    117     93     91     78
 *
 * The same sweep over the force constants is NOT monotone and must not be tuned by
 * eye: at 300 compounds, crossings by HOME_FORCE_ITERATIONS are 174 at 520, 135 at
 * 900, then back up to 178 at 1500, and 183 with damping 0.8. Those are local minima
 * of a chaotic landscape, not improvements — 900 in particular is a lucky draw, so it
 * was left at 520. Compare that with this lever, where six settings in a row move the
 * same way.
 *
 * The price of a bigger box is that fewer compounds fit in one screenful, because the
 * viewBox and the zoom are fixed while the box grows: at 300 compounds the default
 * view holds 40 compounds at 2.8 and 25 at 4.0. That is a real cost and it is the
 * reason this stops at 4.0 rather than continuing down the curve — the user can zoom
 * out (0.6x is allowed) to trade back the other way whenever they want. */
function homeLayoutBoxFor(nodeCount: number) {
  const scale = HOME_LAYOUT_BASE_SCALE * Math.max(1, Math.sqrt(Math.max(nodeCount, 1) / HOME_LAYOUT_REFERENCE_COUNT))
  const width = HOME_VIEWBOX_WIDTH * scale
  const height = HOME_VIEWBOX_HEIGHT * scale
  return {
    width,
    height,
    minX: (HOME_VIEWBOX_WIDTH - width) / 2,
    minY: (HOME_VIEWBOX_HEIGHT - height) / 2,
    maxX: (HOME_VIEWBOX_WIDTH + width) / 2,
    maxY: (HOME_VIEWBOX_HEIGHT + height) / 2,
  }
}
const HOME_IMPORTANT_LABEL_COUNT = 10
const HOME_FORCE_ITERATIONS = 520
const HOME_FORCE_REPULSION = 246
const HOME_FORCE_LINK_DISTANCE = 72
const HOME_FORCE_LINK_STRENGTH = 0.0034
const HOME_FORCE_CENTERING = 0.00028
const HOME_FORCE_DAMPING = 0.68
const HOME_FORCE_COLLISION_DISTANCE = 21.6
const HOME_FORCE_COLLISION_STRENGTH = 0.5

/* How much room a pair of compounds gets, graded by how far apart they are IN THE
 * GRAPH rather than by whether a single line joins them.
 *
 * The earlier cut was binary — "has a line" vs "has none" — and it measured badly:
 * widening the no-line half raised crossings 150 -> 570 at a berth of 24, because
 * 99.4% of pairs have no line, so widening them widens the whole map and drags
 * every real edge along. The graph's own structure says why that was the wrong
 * unit. On the 300-compound map there are 48 connected components: one big one of
 * 170 compounds (56.7%) and 47 islands of 10, 8, 6, 4... 67.6% of all pairs, and
 * 44% of the pairs that sit closer than 20 units, are in DIFFERENT components.
 * Distance tells those two cases apart where "has a line" could not.
 *
 * NO SEPARATION HERE IS FREE. An earlier draft of this comment claimed the
 * cross-component berth cost nothing because no edge spans two islands. That is
 * only half true, and the half it gets wrong is the one that matters: the layout
 * box is a fixed size for a given node count (homeLayoutBoxFor(size) depends on
 * nothing else), so AREA IS CONSERVED. Every unit of separation handed to two
 * compounds is a unit taken from every other pair. Measured, islands at a berth of
 * 24 grow their bounding box 51% (73k -> 111k sq units of a ~197k canvas) and the
 * big component pays for it — so pushing the islands apart still costs crossings
 * even though it stretches no edge.
 *
 * That is why the berths below are FLAT: grading inside a component was implemented
 * and measured, and it loses. Hop-2 pairs 14 -> 17 and hop-3+ 14 -> 20 stretch that
 * component's own real edges (its mean edge length 32.8 -> 40.9, +25%, in a box
 * that did not grow) and it buys 12 fewer label clashes for 37 more crossings.
 * Neighbours also keep the old 14 on their own merits: they are meant to be close,
 * and the line explains why they are.
 *
 * The cross-component berth has to stay near the packing limit for the box — at 300
 * compounds sqrt(area / (n * sqrt(3)/2)) is ~27.5, and past it nothing improves:
 * 30 costs 200 crossings to save 11 clashes. Measured on the live 300-compound map at
 * the old x2.8 base scale:
 *
 *   variant            crossings  label clashes  cross-component pairs under 20
 *   flat 14              150        140           263
 *   islands only, 24     174         86             0
 *   binary cut, 18       210         74           (n/a)
 *   islands + hops, 24   211         74             0
 *
 * Islands-only 24 beats the binary cut on clashes (86 vs 91) and reaches a structural
 * guarantee the binary cut cannot state: no two compounds from different islands are
 * closer than 20 — the nearest such pair in the whole map is 23.86 apart — which is
 * what makes the map read as one dense cluster plus scattered islands.
 *
 * AT THE ADOPTED x4 BASE SCALE THE BERTH NO LONGER BINDS, and that is the point. With
 * room to spare, berth 14 and berth 24 produce byte-identical results (117 crossings,
 * 62 clashes, 0 cross-component pairs under 20) — the islands end up further apart
 * than 24 on their own, so the push never fires and the structural guarantee comes for
 * free instead of being paid for out of the big component's area. That is exactly the
 * trade the comment above warns about, resolved by giving the map more room rather
 * than by tuning the berth: the crossings this berth used to cost at x2.8 (150 -> 174)
 * are gone. It is kept at 24 rather than lowered because at 24 it is demonstrably
 * inert, and it still does its job on any node count where the box is tighter. */
const HOME_HOP_BERTH = [14, 14, 14, 14] as const
const HOME_HOP_CROSS_COMPONENT = 24
/** Marks a pair whose compounds are in different connected components. */
const HOME_HOP_SENTINEL = 255
/* Separation the final pass aims for, as drawn.
 *
 * The box is the 100x118 viewBox at the layout scale, less the 12 margin. The default
 * home map paints 300 compounds with 291 edges (api.ts defaults limit_nodes to 300
 * when there is no centre compound), and hex packing puts the densest uniform gap at
 * sqrt(area / (n * sqrt(3)/2)); at the old x2.8 base that was ~27.5, so both 21.6 and
 * 14 were reachable — measured live, the pass lands on 14.00 exactly, i.e. it
 * converges rather than thrashing. The x4 base raises that limit to ~39, so there is
 * more slack than before, not less. (The figures once quoted here — 120 compounds,
 * 164 edges, 71 crossings — were measured under an older limit_nodes default and no
 * longer describe the home page; only the 120 of HOME_LAYOUT_REFERENCE_COUNT is
 * still 120, and that is the layout reference, not a node count.)
 *
 * The reason to prefer the smaller target is edge length. Asking for 21.6 makes
 * the pass spread the map out to fill the box, which pushes neighbours apart and
 * drags edges across unrelated parts of the graph: measured on the live page,
 * 21.6 gives 129 edge crossings and 5824 units of edge length, versus 71 crossings
 * and 3841 units at 14. Same seed, same node set, same determinism.
 *
 * This target holds at every size because homeLayoutBoxFor grows the box with the
 * compound count: the packing limit stays near 27.5 instead of falling to 11.1 once
 * the whole graph is drawn, so the pass always has room to settle on 14. */
const HOME_FINAL_COLLISION_DISTANCE = 11.2
const HOME_FINAL_COLLISION_ITERATIONS = 420
const homeSearchFilters = [
  { id: 'all', label: 'All' },
  { id: 'compound', label: 'Compounds' },
  { id: 'enzyme', label: 'Enzymes' },
  { id: 'reaction', label: 'Reactions' },
] as const
type HomeSearchFilter = (typeof homeSearchFilters)[number]['id']

type HomeActiveFilters = {
  species: string[]
  organismDomain: OrganismDomain | null
  sourceTypes: string[]
  /** 模型参考分阈值，0 = 不过滤。**只作用于「非膜蛋白」这一档**，膜蛋白豁免。 */
  minScore: number
  /** 「膜蛋白」档。与 `showNonMembrane` 是**平级的两个兄弟**，互不隶属，默认都亮。 */
  showMembrane: boolean
  /** 「非膜蛋白」档 = `'non-membrane'` **加上** `'unannotated'`。分数滑块是它的下级：
   *  这一档不亮时滑块没有作用对象，置灰。 */
  showNonMembrane: boolean
}

/** 膜蛋白标记值。**只有它豁免分数阈值** —— 它和「非膜蛋白」是平级的两档，
 *  滑块挂在后者下面，所以滑块永远藏不掉一个膜蛋白。 */
const MEMBRANE_VALUE = 'membrane'

/** 模型参考分 chip。分数为空就不渲染。
 *
 *  膜蛋白在文案里带 `· membrane` —— 卡片上要解释的正是「它为什么没被阈值筛掉」，
 *  否则用户会以为过滤器坏了。`'non-membrane'` / `'unannotated'` 不出标记：
 *  前者只有 1,262 条、标记没信息量，后者占八成、标上去只是噪声。 */
function EnzymeScoreChip({ score, membrane }: { score?: number | null; membrane?: string | null }) {
  const t = useT()
  if (score == null) return null
  const isMembrane = membrane === MEMBRANE_VALUE
  return (
    <span
      className="enzyme-card-score-chip"
      title={t("DeepSolNet model reference score — not a solubility label")}
    >
      {t('DeepSolNet prediction score')} {score.toFixed(3)}{isMembrane ? ` · ${t('Membrane')}` : ''}
    </span>
  )
}

/** 膜三态的显示文案。`'unannotated'` 不是 `'non-membrane'` —— 前者是没注释（八成），
 *  后者是明确非膜。两者都受分数阈值约束，只有 `'membrane'` 豁免，所以豁免那句
 *  只挂在 membrane 上。 */
function membraneLabel(membrane?: string | null) {
  if (membrane === MEMBRANE_VALUE) return 'Membrane — exempt from the score filter'
  if (membrane === 'non-membrane') return 'Non-membrane'
  if (membrane === 'unannotated') return 'Unannotated'
  return '—'
}

/** Source rows may carry literal placeholders ("--", "n/a") instead of null;
 *  every missing fact on the detail page renders the same em dash. */
function displayValue(value: unknown, fallback = '—'): string {
  if (value === null || value === undefined) return fallback
  const text = String(value).trim()
  if (!text || /^[-–—]+$/.test(text) || /^n\/a$/i.test(text)) return fallback
  return text
}


function formatScopeEValue(value: number): string {
  return value === 0 ? '0' : value.toExponential(2)
}

type Point = { x: number; y: number }

type PairEntry = {
  /** **无向**（`canonicalCompoundPairKey`）—— 同一对化合物只留一条。 */
  key: string
  /** 连线几何端点，方向由筛选后的反应决定。 */
  sourceId: string
  targetId: string
  label: string
  count: number
  /** 这一对端点上**不同的酶**个数 —— 地图那行 `enzyme*N` 要的就是它。
   *  `count` 是记录数：同一个酶用两条反应催化同一对化合物时，后端给两条记录，
   *  于是 `count=2` 而酶只有 1 个（全库 175 个组里 11 个如此；最大的一组
   *  FPP↔squalene 是 7093 vs 3595）。 */
  enzymeCount: number
  /** = `edgeGroupIds[0] ?? null`，保留给「只关心主导方向」的调用点。 */
  edgeGroupId?: string | null
  /** 折叠进来的全部 group，主导方向在前；非复合边为 `[]`。 */
  edgeGroupIds: string[]
  edgeIds: string[]
  edges: HomeGraphEdge[]
  /** 被折掉的另一个方向的端点；这对化合物只有一个方向有记录时为 `null`。 */
  reverseSourceId?: string | null
  reverseTargetId?: string | null
}

type NodeCard = HomeGraphCompound & {
  degree: number
  x: number
  y: number
}

type ExpandedEdgeGroup = {
  key: string
  sourceId: string
  targetId: string
  enzymeId: string
  label: string
  directionMode: 'forward' | 'reverse' | 'bidirectional' | 'undirected'
  edges: HomeGraphEdge[]
  edgeIds: string[]
  reactionIds: string[]
  representative: HomeGraphEdge
  // ---- 合并单元专有（逐酶分组上不存在）----
  // 两条渲染路径（SVG / 卡片栈）按同一批字段取数，所以让合并单元**结构上兼容**
  // 比在每个消费点写分支类型省事得多。
  /** true = 这一条是「某来源的全部酶」的汇总，不是单个酶。 */
  merged?: boolean
  /** 被汇总的来源（`HomeGraphEdge.sourceType`）。 */
  sourceType?: string
  /** 被汇总的酶数（= members.length）。 */
  memberCount?: number
  /** 被汇总的逐酶分组，抽屉逐条列出时用。 */
  members?: ExpandedEdgeGroup[]
}

type ForceLayoutLink = {
  sourceId: string
  targetId: string
  weight: number
}

type ExpansionDirection = 'left' | 'right' | 'top' | 'bottom'

type PanState = {
  viewport: DOMRect
  pointerId: number
  startClientX: number
  startClientY: number
  originCamera: Point
  moved: boolean
  startedOnBackground: boolean
}

type NodeDragState = {
  connectedPairs: PairEntry[]
  pointerId: number
  nodeId: string
  startClientX: number
  startClientY: number
  originPoint: Point
  moved: boolean
}

type PanelDragBounds = {
  stageWidth: number
  stageHeight: number
  width: number
  height: number
  minTop: number
  bottomReserve: number
}

type PanelDragState = {
  pointerId: number
  startClientX: number
  startClientY: number
  originPoint: Point
  bounds: PanelDragBounds
}

type HomeSearchSuggestion = {
  id: string
  kind: EntityKind
  title: string
  subtitle: string
  nodeId?: string
  pairKey?: string
  edgeId?: string
  enzymeId?: string
  reactionId?: string
  entity?: Entity
}

type GraphSearchMatch =
  | { kind: 'node'; nodeId: string }
  | { kind: 'pair'; pair: PairEntry; edges: HomeGraphEdge[] }
  | { kind: 'none' }

/* ---------- Active-filter engine (organism + data source) ---------- */

function homeFiltersActive(filters: HomeActiveFilters) {
  // 两档默认都亮、阈值默认 0，所以「都亮 + 阈值 0」就是默认态，不算有筛选。
  return filters.species.length > 0 || filters.organismDomain !== null || filters.sourceTypes.length > 0
    || filters.minScore > 0 || !filters.showMembrane || !filters.showNonMembrane
}

/** A single sub-edge (composite item or loaded edge) must pass every active dimension. */
function homeUnitPasses(
  unit: {
    organismName?: string | null
    sourceType?: string | null
    deepSolnetScore?: number | null
    membrane?: string | null
  },
  filters: HomeActiveFilters,
) {
  if (filters.species.length > 0 && (!unit.organismName || !filters.species.includes(unit.organismName))) return false
  if (filters.organismDomain && (ORGANISM_DOMAINS.get(unit.organismName ?? '') ?? 'unknown') !== filters.organismDomain) return false
  if (filters.sourceTypes.length > 0 && (!unit.sourceType || !filters.sourceTypes.includes(unit.sourceType))) return false

  // 层级：膜蛋白 / 非膜蛋白 是平级两档；分数阈值是「非膜蛋白」的下级，只约束它。
  const isMembrane = unit.membrane === MEMBRANE_VALUE
  if (isMembrane) return filters.showMembrane
  if (!filters.showNonMembrane) return false
  // 非膜蛋白组 = 'non-membrane' + 'unannotated'。阈值只走到这里，走不到膜蛋白。
  // 拿不到分的酶视为不达标 —— 全库目前每个酶都有分，但「没有数据」不能当成「通过」。
  if (filters.minScore > 0) {
    if (unit.deepSolnetScore == null || unit.deepSolnetScore < filters.minScore) return false
  }
  return true
}

function homeEdgePasses(edge: HomeGraphEdge, filters: HomeActiveFilters) {
  return homeUnitPasses({
    organismName: edge.card?.organismName ?? null,
    sourceType: edge.sourceType ?? null,
    deepSolnetScore: edge.card?.deepSolnetScore ?? null,
    membrane: edge.card?.membrane ?? null,
  }, filters)
}

/** Sub-edges that survive the active filters for a collapsed composite pair (group items first, loaded edges fallback).
 *
 * 折叠后的 pair 可能挂着两个方向的 group（正反各一条记录，见 `buildHomePairs`），
 * 两个都要收 —— 只收 `edgeGroupIds[0]` 会让面板与计数漏掉另一个方向的酶。
 * `edges[]` 只在**确实被折过**（`reverseSourceId` 非空）时才并入：单方向对里有 7 条
 * `edges[]` 与自己的 group 共用 edgeId，无条件并入会改变它们的 `displayCount`。 */
function homePairPassingUnits(pair: PairEntry, groupItemMap: Map<string, HomeGraphEdgeGroupItem[]>, filters: HomeActiveFilters): (HomeGraphEdgeGroupItem | HomeGraphEdge)[] {
  const units: (HomeGraphEdgeGroupItem | HomeGraphEdge)[] = []
  const seen = new Set<string>()
  const push = (unit: HomeGraphEdgeGroupItem | HomeGraphEdge) => {
    if (seen.has(unit.edgeId)) return
    seen.add(unit.edgeId)
    units.push(unit)
  }
  pair.edgeGroupIds.forEach((groupId) => { (groupItemMap.get(groupId) ?? []).forEach(push) })
  if (pair.reverseSourceId) pair.edges.forEach(push)
  if (units.length > 0) return units.filter((unit) => 'card' in unit ? homeEdgePasses(unit, filters) : homeUnitPasses(unit, filters))
  return pair.edges.filter((edge) => homeEdgePasses(edge, filters))
}


function homeUnitLabel(unit: HomeGraphEdgeGroupItem | HomeGraphEdge) {
  if ('card' in unit && unit.card?.primaryName) return unit.card.primaryName
  return unit.label || null
}

/** Stable, compact on-edge annotation for a single sub-edge: UniProt accession when known. */
function homeUnitAccession(unit: HomeGraphEdgeGroupItem | HomeGraphEdge) {
  if ('card' in unit && unit.card) return unit.card.uniprotId || unit.label || null
  return unit.label || null
}

/** One active pathway-mode session: the returned union graph + its cards. */
type PathwaySessionData = {
  graph: HomeGraphData
  cards: HomePathwayCard[]
  total: number
  query: string
}

/** The composer payload a pathway run is launched with (tokens are resolved
 *  server-side, so they may be ids, bare ChEBI numbers or names). */
type PathwayComposerPayload = {
  startCompoundId: string
  endCompoundId: string
  viaCompoundIds: string[]
}

/** One composer slot. ``id`` is the compound the autocomplete resolved (null
 *  while the text is still raw — the server resolves those on Run). */
type PathwayComposerSlot = { id: string | null; text: string }
/** What is *typed* in the composer, as opposed to what is *run*. Kept out of the
 *  URL on purpose: the URL describes the search on screen, this describes the
 *  box. Backing out of a run un-commits the search, and the box keeps the chain
 *  you were describing so you can tweak and re-run it. */
type PathwayDraft = {
  start: PathwayComposerSlot
  end: PathwayComposerSlot
  vias: PathwayComposerSlot[]
}
const emptyPathwayDraft = (): PathwayDraft => ({
  start: { id: null, text: '' },
  end: { id: null, text: '' },
  vias: [],
})

/**
 * `mapSearch` → 稳定的比较键。`undefined`（不在首页）必须与 `null`（裸首页）
 * 分开: 前者是「无信号」, 拿它当「该清空」会在每次打开酶详情页时清掉地图上的检索
 * 结果 —— 那正是这次改动要保住的行为。NUL 分隔是因为化合物名里会出现逗号。
 */
function mapSearchKey(spec: MapSearchRoute | null | undefined): string {
  if (spec === undefined) return 'off-home'
  if (spec === null) return 'none'
  return [spec.mode, spec.query, spec.start, spec.end, ...spec.via].join('\u0000')
}

/** One oriented step (source→target compound pair) of the single route shown in
 *  the in-map detail sub-view. Composite steps carry ``groupId`` (their per-enzyme
 *  edges live behind loadExpandedEdgeGroup, not in the union graph's edges);
 *  single-edge steps carry ``edges`` (the backing edges). */
type PathwayDetailStep = {
  step: number
  sourceId: string
  targetId: string
  sourceName: string
  targetName: string
  groupId: string | null
  edges: HomeGraphEdge[]
}

export function CompoundGraphHome({
  hidden,
  resetNonce,
  onOpenSearch,
  onOpenEnzyme,
  onOpenTool,
  onOpenBlastTable,
  onOpenAssistant,
  onToggleQueue,
  isQueued,
  mapSearch,
  mapSearchNonce,
  onPathwayReady,
  onAssistantGraph,
  pathTask,
  onMapSearch,
  blastSession,
  autoBlastScope,
  onAutoBlastScopeConsumed,
  onResetHome,
  searchSet,
  onSearchSetChange,
  onQueueMany,
}: {
  /**
   * 地图在整个会话里**常驻**，离开首页只隐藏不卸载（见 App.tsx）。
   * 因此 hide 只是移出布局，绝不能影响任何内部状态 —— 用户回来时要一切照旧。
   */
  hidden?: boolean
  /** App 的 `resetHome` 递增值；变化时清掉本组件自己的 scope/通路现场。 */
  resetNonce?: number
  onOpenSearch: (query?: string) => void
  onOpenDownloads: () => void
  onOpenEnzyme: (enzymeId: string) => void
  onOpenTool: (request: SearchToolRequest) => void
  onOpenBlastTable: () => void
  onOpenAssistant?: () => void
  onToggleQueue: (entry: string | Entity) => void
  /** 批量入队（合并抽屉的「Queue all」）。逐条调 `onToggleQueue` 是 O(n²)。 */
  onQueueMany: (entries: Entity[]) => void
  isQueued: (id: string) => boolean
  queueCount: number
  /**
   * URL 上的检索规格 —— 检索是**地址栏的一条记录**, 不是本组件的一段内部 state。
   * 三态: `undefined` 不在首页(无信号, 什么都别动)、`null` 裸首页(清场)、有值(跑它)。
   * 详见 `lib/routes.ts` 的 `MapSearchRoute`。
   */
  mapSearch?: MapSearchRoute | null
  /** 同一个规格被再次提交时递增 —— 只靠它发现「同一个词又按了一次回车」。 */
  mapSearchNonce?: number
  onPathwayReady: (value: { spec: MapSearchRoute; nonce: number } | null) => void
  onAssistantGraph: (graph: AssistantGraph) => void
  pathTask: PathTask | null
  /** 把一次检索交给 App 写进 URL; 本组件只消费回流的 `mapSearch`。 */
  onMapSearch?: (spec: MapSearchRoute | null) => void
  /** Last completed BLAST run (for scoping the map to its hit enzymes). */
  blastSession?: BlastSession | null
  autoBlastScope?: { sessionId: number; nonce: number } | null
  onAutoBlastScopeConsumed?: () => void
  /** Starase Atlas brand → drop every active scope/search and head home. */
  onResetHome?: () => void
  /** 搜索集（检索范围，`[]` = 全部）。图上的取数、联想、scope 检索、展开、通路都按它圈定。 */
  searchSet: string[]
  onSearchSetChange: (next: string[]) => void
}) {
  const t = useT()
  const [graph, setGraph] = useState<HomeGraphData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [graphRetryNonce, setGraphRetryNonce] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const pairSelectionRequest = useRef(0)
  const [failedStructureIds, setFailedStructureIds] = useState<Set<string>>(new Set())
  const [positions, setPositions] = useState<Record<string, Point>>({})
  const [camera, setCamera] = useState<Point>({ x: 0, y: 0 })
  const [zoomScale, setZoomScale] = useState(HOME_INITIAL_ZOOM)
  const [selectedPairKey, setSelectedPairKey] = useState<string | null>(null)
  const [expandedEdges, setExpandedEdges] = useState<HomeGraphEdge[]>([])
  const [expandedLoading, setExpandedLoading] = useState(false)
  const [mapExpanding, setMapExpanding] = useState(false)
  const [multiSelect, setMultiSelect] = useState(false)
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([])
  /** 被点开的合并单元（点合并卡或合并线）—— 抽屉逐条列出它折起来的那些酶。
   *  没有它，被合并的酶就变成「看不到也下载不了」，那是不能接受的。 */
  const [mergedUnit, setMergedUnit] = useState<ExpandedEdgeGroup | null>(null)
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<Set<string>>(new Set())
  const [highlightedEdgeIds, setHighlightedEdgeIds] = useState<Set<string>>(new Set())
  const [highlightedEdgeGroupIds, setHighlightedEdgeGroupIds] = useState<Set<string>>(new Set())
  const [activePathway, setActivePathway] = useState<HomePathwayCard | null>(null)
  /** Two search systems share the map surface. Enzyme mode is the original
   *  keyword/compound/BLAST search; pathway mode composes start → (via…) → end. */
  const [searchMode, setSearchMode] = useState<'enzyme' | 'pathway'>('enzyme')
  const [pathwaySession, setPathwaySession] = useState<PathwaySessionData | null>(null)
  const [selectedPathwayId, setSelectedPathwayId] = useState<string | null>(null)
  const [assistantFocus, setAssistantFocus] = useState<{ card: HomePathwayCard; step?: number } | null>(null)
  const beforeStep = useRef<{ camera: Point; zoom: number } | null>(null)
  const restoreStep = useRef(false)
  const [pendingSearch, setPendingSearch] = useState<'enzyme' | 'blast' | 'pathway' | null>(null)
  const pathwaySearchLoading = pendingSearch === 'pathway'
  const enzymeSearchLoading = pendingSearch === 'enzyme'
  const blastLoading = pendingSearch === 'blast'
  /** Soft business errors surfaced into the composer (SAME_COMPOUND & friends). */
  const [pathwayError, setPathwayError] = useState<string | null>(null)
  /** The search console can be collapsed into a compact summary pill so the map
   *  has more room; a successful pathway run collapses it automatically. */
  const [composerOpen, setComposerOpen] = useState(true)
  const searchBandRef = useRef<HTMLDivElement | null>(null)
  const [searchBandHeight, setSearchBandHeight] = useState(126)
  useEffect(() => {
    const band = searchBandRef.current
    if (!band) return
    const update = () => {
      if (hidden) return
      const height = band.getBoundingClientRect().height
      if (height > 1) setSearchBandHeight(Math.round(height * 10) / 10)
    }
    update()
    const observer = new ResizeObserver(update)
    // Watch the border box so the band's padding transition keeps the measured
    // height in sync while the console expands/collapses.
    observer.observe(band, { box: 'border-box' })
    return () => observer.disconnect()
  }, [hidden])
  /** The left filter panel collapses to give the map the whole width. The panel is
   *  an overlay (the SVG starts at 150px, the panel spans 18..234), so hiding it
   *  only *reveals* graph that was already rendered underneath — the map geometry
   *  is deliberately left alone, which keeps node positions stable across a toggle.
   *  The aside stays mounted and is moved out with transform + visibility rather
   *  than display:none — the latter cannot be transitioned, and unmounting would
   *  drop the filter-menu open/closed state. */
  const [inlineControls, setInlineControls] = useState(() => window.matchMedia('(max-width: 760px)').matches)
  const [filtersOpen, setFiltersOpen] = useState(() => !inlineControls && window.innerHeight > 540)
  const [controlsOpen, setControlsOpen] = useState(false)
  const controlsButtonRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!controlsOpen || inlineControls || !filtersOpen || hidden) return
    const button = controlsButtonRef.current
    const menu = button?.popoverTargetElement
    const sidebar = button?.closest('.graph-filter-sidebar')
    if (!button || !(menu instanceof HTMLElement) || !sidebar) return

    // Both rectangles are viewport-relative, including any sidebar scroll.
    const placeMenu = () => {
      const trigger = button.getBoundingClientRect()
      const bounds = sidebar.getBoundingClientRect()
      const top = clamp(trigger.top, bounds.top, Math.max(bounds.top, bounds.bottom - menu.offsetHeight))
      menu.style.setProperty('--controls-top', `${top}px`)
      menu.style.setProperty('--controls-left', `${bounds.right + 26}px`)
    }
    placeMenu()
    const observer = new ResizeObserver(placeMenu)
    observer.observe(sidebar)
    observer.observe(menu)
    sidebar.addEventListener('scroll', placeMenu)
    window.addEventListener('resize', placeMenu)
    return () => {
      observer.disconnect()
      sidebar.removeEventListener('scroll', placeMenu)
      window.removeEventListener('resize', placeMenu)
      menu.style.removeProperty('--controls-top')
      menu.style.removeProperty('--controls-left')
    }
  }, [controlsOpen, inlineControls, filtersOpen, hidden])
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 760px)')
    const short = window.matchMedia('(max-height: 540px)')
    const sync = () => {
      setFiltersOpen(!narrow.matches && !short.matches)
      setInlineControls(narrow.matches)
      setControlsOpen(false)
    }
    narrow.addEventListener('change', sync)
    short.addEventListener('change', sync)
    return () => {
      narrow.removeEventListener('change', sync)
      short.removeEventListener('change', sync)
    }
  }, [])
  /** The composer unmounts every time it collapses (after a run, or by hand via
   *  the launcher), so its slot text has to live up here — otherwise backing out
   *  of a result reopens the composer blank and the chain just described is gone.
   *  A ref, not state: a keystroke in the composer must not re-render the map. */
  const pathwayDraftRef = useRef<PathwayDraft>(emptyPathwayDraft())
  /** In-map single-route detail sub-view. While non-null the map graph/positions/
   *  camera are swapped to exactly one returned route's chain; ``restore`` is the
   *  union-results view snapshot given back on "返回结果". Never Date.now()-keyed. */
  const [pathwayDetail, setPathwayDetail] = useState<{
    card: HomePathwayCard
    graph: HomeGraphData
    chain: string[]
    restore: { graph: HomeGraphData; positions: Record<string, Point>; camera: Point; zoom: number }
  } | null>(null)
  /** Right slide-in enzyme picker (per-step multi-select) opened by the detail
   *  bar's Download button.While open the map stays fully usable (no modal backdrop):
   *  this 0-based index into the route's step list (buildPathwayDetailSteps) is
   *  the picker's *current step*, shared with the map so that a step chip in the
   *  popup and a chain-edge click on the map both switch it (bidirectional).
   *  ``pickerGroupEdges`` caches each composite step's per-enzyme fan-out as it is
   *  opened (lazily, one network round-trip per group) and feeds both the popup's
   *  candidate list and the map's expanded-edge fan-out. */
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerStepIndex, setPickerStepIndex] = useState(0)
  const [assistantSelection, setAssistantSelection] = useState<string[]>([])
  const [pickerGroupEdges, setPickerGroupEdges] = useState<Record<string, HomeGraphEdge[]>>({})
  const [pickerGroupLoading, setPickerGroupLoading] = useState<string[]>([])
  const pickerGroupRequestedRef = useRef<Set<string>>(new Set())
  /** 连星 trace state. While ``traceChain`` is non-null the user is building a
   *  pathway by clicking map compounds one hop at a time. The chain always starts
   *  at the session's start compound; each next pick must be a compound the
   *  current last node feeds a directed (source → target) map pair into, and may
   *  not already be on the chain (no loops). Reaching the session end compound
   *  finishes the trace and returns a pathway card for the traced chain. */
  const [traceChain, setTraceChain] = useState<string[] | null>(null)
  const traceBarRef = useRef<HTMLDivElement>(null)
  const traceView = useRef<{ zoom: number; camera: Point } | null>(null)
  /** One-line guidance shown in the trace bar (illegal pick, current hint...). */
  const [traceHint, setTraceHint] = useState<string | null>(null)
  const [searchFeedback, setSearchFeedbackState] = useState<{ text: string; error: boolean } | null>(null)
  // 中性提示与失败提示共用一条横幅，但失败必须长得像失败：错误配色 + role=alert。
  const setSearchFeedback = (text: string | null) => setSearchFeedbackState(text ? { text, error: false } : null)
  const setMapSearchFeedbackError = (text: string) => setSearchFeedbackState({ text, error: true })
  const [scopeSearch, setScopeSearch] = useState<{
    query: string
    total: number
    shown: number
    kind: 'compound' | 'enzyme'
    anchorLabel?: string
    reactionCount?: number
  } | null>(null)
  const [noResult, setNoResult] = useState(false)
  const [noResultMessage, setNoResultMessage] = useState<{ reverse?: PathwayComposerPayload; blast?: boolean; key: string; params?: Record<string, string | number> } | null>(null)
  /** Active BLAST scope: the map shows the hit enzymes' neighbourhood subgraph. */
  const [blastScope, setBlastScope] = useState<{ sessionId: number; queryLength: number; searchedSubjects: number; threshold: number; hits: number } | null>(null)
  const [blastHitMap, setBlastHitMap] = useState<Map<string, BlastHit>>(new Map())
  /** Matched enzyme ids of the current keyword *enzyme* scope. Used to tell
   *  retrieved single edges (the searched enzymes) apart from background
   *  isoenzymes that surface when a composite edge is expanded. Null whenever no
   *  enzyme scope is active (browse / compound scope / BLAST uses blastHitMap). */
  const [enzymeScopeHitIds, setEnzymeScopeHitIds] = useState<Set<string> | null>(null)
  /** 本次化合物检索**搜到的那个化合物**。图上要把它放大，用户才知道「我搜的是它」。
   *  独立于 `highlightedNodeIds`：后者被点选、通路、连星等手势反复改写甚至清空，
   *  而这个只在一次新检索里重设 —— 放大标记必须比高亮活得久。 */
  const [searchAnchorIds, setSearchAnchorIds] = useState<Set<string>>(new Set())
  const { lang } = useLang()
  const [order, setOrder] = useState<DisplayOrder | null>(null)
  const displayOrder = order ?? (lang === 'zh' ? 'zh' : 'original')
  type FocusMode = 'dim' | 'only' | 'all'
  // A fresh search shows its complete result until the user picks a mode or node.
  const [focusMode, setFocusMode] = useState<FocusMode | null>(null)
  const [loadingFullMap, setLoadingFullMap] = useState(false)
  const fullMapRequest = useRef(0)
  const fullMaps = useRef(new WeakSet<HomeGraphData>())
  const [viewSwitch, setViewSwitch] = useState(0)
  const appliedViewSwitch = useRef(0)
  const [guideOpen, setGuideOpen] = useState(false)
  const zh = lang === 'zh'
  const [panelCollapsed, setPanelCollapsed] = useState(false)
  const [selectionNonce, setSelectionNonce] = useState(0)
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [edgeLoadFailed, setEdgeLoadFailed] = useState(false)
  useEffect(() => {
    setPanelCollapsed(false)
    setSelectedOnly(false)
    setMultiSelect(false)
  }, [selectedPairKey, selectedNodeId])
  const [copiedSmiles, setCopiedSmiles] = useState<string | null>(null)
  const [smilesCopyError, setSmilesCopyError] = useState(false)
  const scopeFeedbackRef = useRef<HTMLDivElement | null>(null)
  const [scopeFeedbackHeight, setScopeFeedbackHeight] = useState(0)

  useLayoutEffect(() => {
    const feedback = scopeFeedbackRef.current
    if (!feedback) {
      setScopeFeedbackHeight(0)
      return
    }
    const updateHeight = () => setScopeFeedbackHeight(feedback.getBoundingClientRect().height + 12)
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(feedback, { box: 'border-box' })
    return () => observer.disconnect()
  }, [scopeSearch, blastScope, enzymeSearchLoading, blastLoading, searchMode, loading, hidden])
  const [searchValue, setSearchValue] = useState(mapSearch?.query ?? '')
  const [searchFocused, setSearchFocused] = useState(false)
  const [searchFilter, setSearchFilter] = useState<HomeSearchFilter>('all')
  const [librarySuggestions, setLibrarySuggestions] = useState<HomeSearchSuggestion[]>([])
  const [librarySearchLoading, setLibrarySearchLoading] = useState(false)
  const [selectedLibraryItem, setSelectedLibraryItem] = useState<Entity | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const closeExport = useCallback(() => setExportOpen(false), [])
  const { settings: { nodeSize, edgeThickness, labelFontScale }, update } = useWorkspace()
  const { theme } = useTheme()
  const setNodeSize = (value: number) => update({ nodeSize: value })
  const setEdgeThickness = (value: number) => update({ edgeThickness: value })
  const setLabelFontScale = (value: number) => update({ labelFontScale: value })
  const [nodeLabelSize, setNodeLabelSize] = useState(1.7)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      const pixelsPerUnit = Math.min(width / HOME_VIEWBOX_WIDTH, height / HOME_VIEWBOX_HEIGHT) * zoomScale
      if (pixelsPerUnit > 0) setNodeLabelSize(1.7 + 5 / pixelsPerUnit)
    })
    observer.observe(svg)
    return () => observer.disconnect()
  }, [loading, error, graph, zoomScale])
  // 两档 chip 默认都亮、阈值默认 0 —— 打开就是全显示，与加筛选器之前的默认视图一致。
  const [activeFilters, setActiveFilters] = useState<HomeActiveFilters>({
    species: [], organismDomain: null, sourceTypes: [], minScore: 0, showMembrane: true, showNonMembrane: true,
  })
  const [speciesOptions, setSpeciesOptions] = useState<string[]>([])
  /** 后端 sourceTypes 枚举; 拉不到就退回内置的 4 个值。 */
  const [sourceTypesFromApi, setSourceTypesFromApi] = useState<string[]>([])
  const [speciesMenuOpen, setSpeciesMenuOpen] = useState(false)
  const [speciesQuery, setSpeciesQuery] = useState('')
  const [activeNodeDragId, setActiveNodeDragId] = useState<string | null>(null)
  const [panelPosition, setPanelPosition] = useState<Point | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const panRef = useRef<PanState | null>(null)
  const nodeDragRef = useRef<NodeDragState | null>(null)
  const panelDragRef = useRef<PanelDragState | null>(null)
  const compoundPanelRef = useRef<HTMLDivElement | null>(null)
  const nodeHintRef = useRef<HTMLDivElement>(null)
  const enzymeStackRef = useRef<HTMLDivElement>(null)
  const graphRef = useRef<HomeGraphData | null>(null)
  const positionsRef = useRef<Record<string, Point>>({})
  const nodeElementsRef = useRef(new Map<string, SVGGElement>())
  const edgeElementsRef = useRef(new Map<string, SVGGElement>())
  const enzymeHitsRef = useRef<SVGGElement>(null)
  const nodeFrameRef = useRef<number | null>(null)
  const cameraRef = useRef<Point>({ x: 0, y: 0 })
  /** 相机/缩放的真值。拖拽和滚轮每帧只改这两个 ref + 直接写 DOM transform，
      不进 React state —— 否则每次 pointermove 都重渲染整张 SVG(几百上千个节点)，
      图越大越闪。手势结束才 commit 回 state(见 finishMapPan / handleMapWheel)。 */
  const zoomScaleRef = useRef(HOME_INITIAL_ZOOM)
  const cameraLayerRef = useRef<SVGGElement | null>(null)
  const overviewWindowRef = useRef<SVGRectElement>(null)
  const overviewDrag = useRef<{
    pointerId: number
    inverse: DOMMatrix
    grab: Point
  } | null>(null)
  const viewportSize = useRef({ width: HOME_VIEWBOX_WIDTH, height: HOME_VIEWBOX_HEIGHT })
  const cameraFrameRef = useRef<number | null>(null)
  const zoomCommitTimerRef = useRef<number | null>(null)
  const expansionKeysRef = useRef<Set<string>>(new Set())
  const expandingRef = useRef(false)
  const prevFiltersActiveRef = useRef(false)
  const browseSnapshotRef = useRef<{ graph: HomeGraphData; positions: Record<string, Point>; camera: Point; zoom: number } | null>(null)
  /** The pathway card that was selected when 连星 began, so Cancel can restore it. */
  const preTraceRef = useRef<{ card: HomePathwayCard | null; id: string | null }>({ card: null, id: null })
  /** Handle for the auto-dismissing 连星 hint message timer. */
  const traceHintTimerRef = useRef<number | null>(null)
  /** 上一次真正执行过的 URL 检索 (规格键 + nonce), 用来判断这次要不要动。 */
  const appliedMapSearchRef = useRef<{ key: string; nonce: number } | null>(null)
  const [mapSearchTransitioning, setMapSearchTransitioning] = useState(false)
  const autoBlastHandledRef = useRef<number | null>(null)

  // 搜索集变了要重新取图 —— 首页这张「全局浏览图」本身就是一次检索,
  // 所以它也在搜索集的作用范围内（`selection_mode=global` 走的是同一条边查询）。
  // `searchSet` 只在真的改动时换引用（App 里每次都是新数组），所以不会白重跑。
  useEffect(() => {
    let cancelled = false
    // A new search set invalidates the result of the same URL, even if the
    // scope was changed on a detail page while the map was hidden.
    appliedMapSearchRef.current = null
    cancelMapSearch()
    setLoading(true)
    setError(null)
    setFocusMode(null)
    loadHomeGraph({ sourceTypes: searchSet })
      .then((payload) => {
        if (cancelled) return
        setGraph(payload)
        const layout = createHomeLayout(payload)
        setPositions(layout.positions)
        setCamera({ x: 0, y: 0 })
        setSelectedNodeId(null)
        setSelectedPairKey(null)
        setExpandedEdges([])
        setSelectedEdgeIds([])
        // 换搜索集会整张图换掉，而下面这些 scope/session 状态**重置的是图，不是它们**。
        // 不一起清就会出现「浏览图 + 还活着的通路 session」：`scopeActive` 为真、
        // 结果卡片照常渲染，但高亮键指向已经不在图里的节点。
        // 地图常驻之后这条路更容易走到（酶详情页上也有搜索集控件），所以在这里收口。
        setPathwayDetail(null)
        setPickerOpen(false)
        setPathwaySession(null)
        setSelectedPathwayId(null)
        setActivePathway(null)
        setPathwayError(null)
        setNoResult(false)
        setNoResultMessage(null)
        setHighlightedNodeIds(new Set())
        setHighlightedEdgeIds(new Set())
        setHighlightedEdgeGroupIds(new Set())
        setScopeSearch(null)
        setEnzymeScopeHitIds(null)
        setSearchAnchorIds(new Set())
        setBlastScope(null)
        setBlastHitMap(new Map())
        // 快照记的是「旧搜索集下的浏览图」，换集后已经对不上了，必须作废。
        browseSnapshotRef.current = null
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load graph data')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [searchSet, graphRetryNonce])

  useEffect(() => {
    let cancelled = false
    // module=graph: 物种下拉必须与图上能出现的酶同域 (metadata.py 按 module 收窄),
    // 否则会出现「选了一个物种、图却是空的」—— 96k 全量下物种有一万多个, 能进图的只是一部分。
    loadMetadataFilters('graph')
      .then((payload) => {
        if (cancelled) return
        setSpeciesOptions((payload.organisms || []).slice())
        setSourceTypesFromApi(payload.sourceTypes || [])
      })
      .catch(() => {
        if (!cancelled) {
          setSpeciesOptions([])
          setSourceTypesFromApi([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    graphRef.current = graph
  }, [graph])

  useEffect(() => {
    positionsRef.current = positions
  }, [positions])


  useEffect(() => {
    // The trace-hint message auto-dismisses on a timer; clear it on unmount so
    // it never touches unmounted state (React warns otherwise).
    return () => {
      if (traceHintTimerRef.current !== null) window.clearTimeout(traceHintTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const movePanel = (event: PointerEvent) => {
      const dragState = panelDragRef.current
      if (!dragState || dragState.pointerId !== event.pointerId) return
      const nextPoint = clampPanelPosition({
        x: dragState.originPoint.x + event.clientX - dragState.startClientX,
        y: dragState.originPoint.y + event.clientY - dragState.startClientY,
      }, dragState.bounds)
      setPanelPosition(nextPoint)
    }
    const finishPanel = (event: PointerEvent) => {
      const dragState = panelDragRef.current
      if (!dragState || dragState.pointerId !== event.pointerId) return
      panelDragRef.current = null
    }
    window.addEventListener('pointermove', movePanel)
    window.addEventListener('pointerup', finishPanel)
    window.addEventListener('pointercancel', finishPanel)
    return () => {
      window.removeEventListener('pointermove', movePanel)
      window.removeEventListener('pointerup', finishPanel)
      window.removeEventListener('pointercancel', finishPanel)
    }
  }, [])

  const viewModel = useMemo(() => createHomeViewModel(graph, positions, selectedPairKey, expandedEdges), [graph, positions, selectedPairKey, expandedEdges])
  const overview = useMemo(() => {
    const points = viewModel.nodes.map(node => positions[node.compoundId]).filter(Boolean)
    if (!points.length) return null
    const horizontal = points.map(point => point.x)
    const vertical = points.map(point => point.y)
    const left = Math.min(...horizontal)
    const right = Math.max(...horizontal)
    const top = Math.min(...vertical)
    const bottom = Math.max(...vertical)
    const height = Math.max(HOME_VIEWBOX_HEIGHT, bottom - top + 20, (right - left + 20) * 0.75)
    const width = height * 4 / 3
    return {
      left: (left + right - width) / 2,
      top: (top + bottom - height) / 2,
      width,
      height,
    }
  }, [viewModel, positions])

  const cameraTransform = (camera: Point, zoom: number) =>
    `translate(${camera.x + HOME_VIEWBOX_WIDTH / 2} ${camera.y + HOME_VIEWBOX_HEIGHT / 2}) scale(${zoom}) translate(${-HOME_VIEWBOX_WIDTH / 2} ${-HOME_VIEWBOX_HEIGHT / 2})`

  const syncCamera = useCallback((offset: Point, zoom: number) => {
    const frame = overviewWindowRef.current
    if (!overview || !frame) {
      cameraRef.current = offset
      return
    }
    // A detail panel needs room to center even the outermost node. Clip the
    // overview frame to the graph when the viewport extends past its edges.
    const inspecting = compoundPanelRef.current || enzymeStackRef.current
    const width = viewportSize.current.width / zoom
    const height = viewportSize.current.height / zoom
    const project = (start: number, extent: number, visible: number, center: number, shift: number) => {
      const travel = inspecting ? extent / 2 + visible / 4 : Math.max(0, (extent - visible) / 2)
      const middle = start + extent / 2
      const value = clamp(center - shift / zoom, middle - travel, middle + travel)
      const from = Math.max(start, value - visible / 2)
      return { shift: (center - value) * zoom, from, size: Math.min(start + extent, value + visible / 2) - from }
    }
    const x = project(overview.left, overview.width, width, HOME_VIEWBOX_WIDTH / 2, offset.x)
    const y = project(overview.top, overview.height, height, HOME_VIEWBOX_HEIGHT / 2, offset.y)
    cameraRef.current = { x: x.shift, y: y.shift }
    cameraLayerRef.current?.setAttribute('transform', cameraTransform(cameraRef.current, zoom))
    frame.setAttribute('x', String(x.from))
    frame.setAttribute('y', String(y.from))
    frame.setAttribute('width', String(x.size))
    frame.setAttribute('height', String(y.size))
  }, [overview])

  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg || !overview) return
    const resize = () => {
      const { clientWidth, clientHeight } = svg
      const scale = Math.min(clientWidth / HOME_VIEWBOX_WIDTH, clientHeight / HOME_VIEWBOX_HEIGHT)
      if (!scale) return
      viewportSize.current = { width: clientWidth / scale, height: clientHeight / scale }
      syncCamera(cameraRef.current, zoomScaleRef.current)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(svg)
    return () => observer.disconnect()
  }, [overview, syncCamera, loading, error])

  useLayoutEffect(() => {
    syncCamera(camera, zoomScale)
  }, [camera, zoomScale, syncCamera])
  const depthById = useMemo(() => buildMapDepths(viewModel.nodes, viewModel.pairs), [viewModel])
  const selectedPair = viewModel.pairs.find((pair) => pair.key === selectedPairKey) ?? null
  const selectedNode = viewModel.nodes.find((node) => node.compoundId === selectedNodeId) ?? null
  const assistantNode = selectedNode && (selectedNode.compoundId + ' · ' + selectedNode.name).slice(0, 160)
  useEffect(() => {
    const card = pathwayDetail?.card ?? pathwaySession?.cards.find(item => item.pathwayId === selectedPathwayId) ?? activePathway
    onAssistantGraph({
      tracing: !!traceChain,
      detailOpen: !!pathwayDetail,
      pickerOpen,
      zoomedStep: !!assistantFocus?.step,
      routeCount: pathwaySession?.cards.length,
      routeQuery: pathwaySession?.query,
      routeNumber: card && pathwaySession ? pathwaySession.cards.indexOf(card) + 1 : undefined,
      node: assistantNode ?? undefined,
      checked: pickerOpen ? assistantSelection : undefined,
      checkedCount: pickerOpen ? assistantSelection.length : undefined,
      route: card?.summary.slice(0, 500),
      steps: card?.stepCount,
      step: pickerOpen ? pickerStepIndex + 1 : assistantFocus?.step,
      total: pathwaySession?.total,
      routes: pathwaySession?.cards.slice(0, 5).map(item => item.summary.slice(0, 500)),
    })
  }, [assistantNode, activePathway, pathwayDetail, pathwaySession, selectedPathwayId, pickerOpen, pickerStepIndex, assistantSelection, assistantFocus, traceChain, onAssistantGraph])
  const groupItemMap = useMemo(() => {
    const map = new Map<string, HomeGraphEdgeGroupItem[]>()
    graph?.edgeGroups.forEach((group) => {
      if (group.items && group.items.length > 0) map.set(group.edgeGroupId, group.items)
    })
    return map
  }, [graph])
  const anyFilterActive = homeFiltersActive(activeFilters)
  const directions = useMemo(() => directionIndex(graph, anyFilterActive ? activeFilters : undefined), [graph, activeFilters, anyFilterActive])
  const routeDirections = useMemo(() => directionIndex(pathwaySession?.graph ?? null), [pathwaySession?.graph])
  const routeStatus = (ids: string[]) => {
    const uncertain = ids.slice(1).flatMap((to, i) => routeDirections.get(pairKey(ids[i], to)) === true ? [] : [i + 1])
    if (!uncertain.length) return zh ? '各步均有方向记录' : 'Direction recorded at every step'
    return <em className="flow-candidate">{zh ? `候选 · 第 ${uncertain.join('、')} 步方向未知` : `Candidate · unknown direction at step ${uncertain.join(', ')}`}</em>
  }
  const pairMode = ({ sourceId, targetId }: PairEntry) => flowMode(
    directions.get(pairKey(sourceId, targetId)) === true,
    directions.get(pairKey(targetId, sourceId)) === true,
  )
  const activePathwayStepKeys = useMemo(() => {
    if (!activePathway) return null
    const chain = activePathway.compoundIds
    if (!chain || chain.length < 2) return null
    const keys = new Set<string>()
    for (let index = 0; index < chain.length - 1; index += 1) {
      keys.add(canonicalCompoundPairKey(chain[index], chain[index + 1]))
    }
    return keys
  }, [activePathway])
  // A pathway session pins the map to its union graph: browsing must not expand
  // neighbourhoods into it (drag-to-edge is gated on scopeActive at :522).
  const scopeActive = Boolean(scopeSearch || blastScope || pathwaySession)
  /** True while the in-map single-route detail sub-view is open. Gates every
   *  pathway-mode floating panel (composer/launcher/连星/results list) off. */
  const detailOpen = pathwayDetail !== null
  /** 1..stepCount step list of the open detail route. Memoised once per detail so
   *  the picker's step bar, the picker step-state effects and the map→step edge
   *  click mapping all share one stable array (buildPathwayDetailSteps is pure). */
  const detailSteps = useMemo(
    () => (pathwayDetail ? buildPathwayDetailSteps(pathwayDetail.card, pathwayDetail.graph) : []),
    [pathwayDetail],
  )
  const speciesSelectOptions = useMemo(() => {
    const present = new Set<string>()
    // 搜索集生效时，物种下拉的取值域必须跟着收窄到「当前作用域真的画得出」的那些 ——
    // 与来源 chips 同一条原则（见 sourceOptionsFromUnits）：下拉里出现一个「选了就空」
    // 的物种，正是 metadata.py 按 module 收窄要防的那件事，只是换成按搜索集收窄。
    // 搜索集为空（默认，全部）时维持原行为：API 的图域物种 ∪ 当前图上出现的。
    if (searchSet.length === 0) speciesOptions.forEach((species) => present.add(species))
    groupItemMap.forEach((items) => items.forEach((item) => { if (item.organismName) present.add(item.organismName) }))
    return [...present].sort((a, b) => a.localeCompare(b))
  }, [speciesOptions, groupItemMap, searchSet])
  const pairFilterMeta = useMemo(() => {
    const meta = new Map<string, { visible: boolean; passing: number; enzymes: number; singleLabel: string | null }>()
    if (anyFilterActive) {
      viewModel.pairs.forEach((pair) => {
        const passing = homePairPassingUnits(pair, groupItemMap, activeFilters)
        const first = passing[0]
        meta.set(pair.key, {
          visible: passing.length > 0,
          passing: passing.length,
          // 过滤后剩下的**不同的酶**数 —— `passing` 是单元（记录）数，两者不等的原因同 `PairEntry.enzymeCount`。
          enzymes: new Set(passing.map((unit) => unit.enzymeId)).size,
          singleLabel: passing.length === 1 && first ? homeUnitLabel(first) : null,
        })
      })
    }
    return meta
  }, [anyFilterActive, viewModel.pairs, groupItemMap, activeFilters])
  const pairEdges = selectedPairKey ? (expandedEdges.length > 0 ? expandedEdges : selectedPair?.edges ?? []).filter((edge) => (anyFilterActive ? homeEdgePasses(edge, activeFilters) : true)) : []
  const expandedEdgeGroups = useMemo(
    () => groupExpandedEdgesByEnzyme(pairEdges, selectedPair?.sourceId, selectedPair?.targetId),
    [pairEdges, selectedPair?.sourceId, selectedPair?.targetId],
  )
  /**
   * 渲染用的单元列表 —— 在**已有的逐酶分组之后**再加一层合并（见
   * `mergeAutoAnnotatedUnits`）。只有 SVG 与卡片栈读它；`expandedEdgeGroups`
   * 仍是逐酶的真值，筛选和下载都不受影响。
   */
  const expandedRenderUnits = useMemo(() => mergeAutoAnnotatedUnits(expandedEdgeGroups), [expandedEdgeGroups])
  const stackPairKeyRef = useRef<string | null>(null)
  const selectedIds = new Set(selectedEdgeIds)
  const unitsByEdgeId = new Map<string, ExpandedEdgeGroup>()
  for (const unit of expandedRenderUnits) {
    for (const id of unit.edgeIds) {
      if (selectedIds.has(id)) unitsByEdgeId.set(id, unit)
    }
  }
  const selectedUnits = new Set<ExpandedEdgeGroup>()
  for (const id of selectedEdgeIds) {
    const unit = unitsByEdgeId.get(id)
    if (unit) selectedUnits.add(unit)
  }
  // Reorder only the cards. The fan's curve offsets depend on the original order.
  // 多选时保持原顺序：勾选一张卡片就把它提到顶部会让列表来回跳动。
  const cardUnits = !multiSelect && selectedUnits.size
    ? [...selectedUnits, ...expandedRenderUnits.filter(unit => !selectedUnits.has(unit))]
    : expandedRenderUnits
  useLayoutEffect(() => {
    const pairChanged = stackPairKeyRef.current !== selectedPairKey
    stackPairKeyRef.current = selectedPairKey
    const el = enzymeStackRef.current
    if (!el) return
    // 多选勾选卡片时保持当前滚动位置，只在切换边或单选命中时回到顶部。
    if (pairChanged || !multiSelect) el.scrollTop = 0
  }, [selectedPairKey, selectedEdgeIds, multiSelect])
  // Enzyme ids that count as "retrieved by the active search". BLAST scopes use
  // the hit map; keyword enzyme scopes use the ids that matched. Compound scopes
  // and the plain browse map have no retrieved set — expanded single edges keep
  // their ordinary look there.
  const scopeHitSet = useMemo(() => {
    if (blastScope && blastHitMap.size > 0) return new Set(blastHitMap.keys())
    if (scopeSearch?.kind === 'enzyme') return enzymeScopeHitIds
    return null
  }, [blastScope, blastHitMap, enzymeScopeHitIds, scopeSearch])
  const selectedPairTotal = selectedPair ? Math.max(selectedPair.count, selectedPair.edges.length) : 0
  const visibleEdgeCount = viewModel.pairs.reduce((sum, pair) => sum + Math.max(pair.count, pair.edges.length || 0), 0)

  // 来源筛选的选项 = 当前图上**实际出现**的来源 (见 sourceOptionsFromUnits):
  // 图只画有反应注释的酶, 选项里若出现图上没有的来源, 用户一选就是一张空图。
  //
  // ⚠️ 必须连 groupItemMap 一起收 —— 只收 pair.edges 是个几乎恒真的陷阱:
  // buildHomePairs 给每个 edgeGroup 建 pair 时 `edges: []`(:3652), 只有顶层
  // graph.edges 会被填。首页 payload 实测 157 组 / 36,452 条 items, 而 edges 只有
  // 7 条 —— 于是 seen 只反映那 7 条边的来源。当前恰好奇偶性地两个来源都在里面
  // (5 swiss_prot + 2 trembl), 所以看不出错; 一旦 edges 为 0(limit_nodes 小、
  // 或加了筛选), present 为空 -> sourceOptionsFromUnits 回退成 API 全枚举,
  // 选项里就会出现图上一个都没有的 ai_literature / manual_literature,
  // 用户一选就是空图 —— 正是本函数注释要防的那件事。
  // 物种选项(:523-528)收的就是 groupItemMap, 两者现在一致。
  const sourceFilterOptions = useMemo(() => {
    const seen = new Set<string>()
    groupItemMap.forEach((items) => items.forEach((item) => { if (item.sourceType) seen.add(item.sourceType) }))
    viewModel.pairs.forEach((pair) => {
      pair.edges.forEach((edge) => {
        if (edge.sourceType) seen.add(edge.sourceType)
      })
    })
    // 搜索集是硬边界: 集外的来源在这批数据里一个都没有, 列出来用户一选就是空图 ——
    // 正是上面注释要防的那件事。空集时不回退到 API 全枚举(那会列出 0 行的枚举值)。
    return sourceOptionsFromUnits(sourceTypesFromApi, seen, searchSet.length > 0 ? searchSet : null)
  }, [viewModel, groupItemMap, sourceTypesFromApi, searchSet])
  const compoundName = (compoundId: string) => viewModel.nodes.find((node) => node.compoundId === compoundId)?.name || compoundId
  const compoundTitle = (id: string) => displayName(compoundName(id), displayOrder)
  // ---- 连星 support data -------------------------------------------------
  // Every server-returned card begins at the session start compound and ends at
  // the session end compound, so those anchor the trace. Legal hops come from the
  // directed (source → target) pair graph actually drawn, which is exactly the
  // graph a traced chain has to light up; organism/source filters hide edges
  // only at render time, so a filtered-out pair is also not a legal hop.
  const traceStartId = pathwaySession?.cards[0]?.compoundIds[0] ?? null
  const traceEndId = (() => {
    const ids = pathwaySession?.cards[0]?.compoundIds
    return ids && ids.length > 0 ? ids[ids.length - 1] : null
  })()
  const traceAdjacency = useMemo(() => {
    const map = new Map<string, Set<string>>()
    const addHop = (from: string, to: string) => {
      const targets = map.get(from)
      if (targets) targets.add(to)
      else map.set(from, new Set([to]))
    }
    viewModel.pairs.forEach((pair) => {
      if (anyFilterActive) {
        const meta = pairFilterMeta.get(pair.key)
        if (!meta || !meta.visible) return
      }
      if (directions.has(pairKey(pair.sourceId, pair.targetId))) addHop(pair.sourceId, pair.targetId)
      if (pair.reverseSourceId && pair.reverseTargetId && directions.has(pairKey(pair.reverseSourceId, pair.reverseTargetId))) {
        addHop(pair.reverseSourceId, pair.reverseTargetId)
      }
    })
    return map
  }, [viewModel.pairs, anyFilterActive, pairFilterMeta, directions])
  const traceCurrentId = traceChain ? traceChain[traceChain.length - 1] : null
  /** Compounds the current last node may legally step into next: its visible
   *  out-neighbours minus anything already on the trace (the no-loop rule). */
  const traceNextIds = useMemo(() => {
    if (!traceChain || traceChain.length === 0) return null
    const onChain = new Set(traceChain)
    const next = new Set<string>()
    const outgoing = traceAdjacency.get(traceChain[traceChain.length - 1])
    if (outgoing) outgoing.forEach((id) => { if (!onChain.has(id)) next.add(id) })
    return next
  }, [traceChain, traceAdjacency])

  // Fit only the current hop in the uncovered portion of the SVG. Keep the
  // original layout and focus preference intact, including on undo and resize.
  useLayoutEffect(() => {
    const svg = svgRef.current
    const bar = traceBarRef.current
    if (!svg || !bar || !traceCurrentId || !traceNextIds || hidden) return
    const fit = () => {
      const box = svg.getBoundingClientRect()
      const unit = Math.min(box.width / HOME_VIEWBOX_WIDTH, box.height / HOME_VIEWBOX_HEIGHT)
      if (!unit) return
      const sidebar = svg.parentElement?.querySelector('.graph-filter-sidebar:not(.is-collapsed)')
      const left = Math.max(box.left, sidebar?.getBoundingClientRect().right ?? box.left)
      const top = Math.max(box.top, bar.getBoundingClientRect().bottom)
      const points = [traceCurrentId, ...traceNextIds].map(id => positionsRef.current[id]).filter(Boolean)
      if (!points.length) return
      const xs = points.map(p => p.x), ys = points.map(p => p.y)
      const x = Math.min(...xs), y = Math.min(...ys)
      const w = Math.max(...xs) - x, h = Math.max(...ys) - y
      const zoom = Math.max(0.2, Math.min(HOME_INITIAL_ZOOM,
        (box.right - left - 48) / (unit * (w + 16)),
        (box.bottom - top - 100) / (unit * (h + 14))))
      zoomScaleRef.current = zoom
      setZoomScale(zoom)
      focusCameraOnPoint({ x: x + w / 2, y: y + h / 2 }, {
        x: HOME_VIEWBOX_WIDTH / 2 + (left - box.left) / (2 * unit),
        y: HOME_VIEWBOX_HEIGHT / 2 + (top - box.top - 48) / (2 * unit),
      })
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(svg)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [traceCurrentId, traceNextIds, filtersOpen, hidden])
  // Fit the horizontal pathway chain or union graph into the visible part of the
  // stage, keeping it clear of the sidebar, results panel and floating
  // detail card. Skipped while 连星 owns the camera so its own hop-fit stays exact.
  const pathwayFitActive = Boolean(pathwaySession) && traceChain === null
  useLayoutEffect(() => {
    if (!pathwayFitActive) return
    const svg = svgRef.current
    if (!svg) return
    // Ignore the zero-size/restore cycle of a hidden map. Preserve manual
    // pan and zoom unless the space available for the pathway actually changes.
    let lastBounds = ''
    const fit = () => {
      const box = svg.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) return
      const ids = assistantFocus?.card.compoundIds
      const step = assistantFocus?.step
      const points = ids
        ? (step ? ids.slice(step - 1, step + 1) : ids).map(id => positionsRef.current[id]).filter(Boolean)
        : Object.values(positionsRef.current)
      if (points.length === 0) return
      const unit = Math.min(box.width / HOME_VIEWBOX_WIDTH, box.height / HOME_VIEWBOX_HEIGHT)
      if (!unit) return
      const offsetX = box.left + (box.width - HOME_VIEWBOX_WIDTH * unit) / 2
      const offsetY = box.top + (box.height - HOME_VIEWBOX_HEIGHT * unit) / 2
      const page = svg.closest('.home-map-page')
      let left = box.left
      let right = box.right
      let top = box.top
      let bottom = box.bottom
      const sidebar = page?.querySelector<HTMLElement>('.graph-filter-sidebar:not(.is-collapsed)')
      const assistant = document.querySelector('.database-assistant:not(.is-docked) .database-assistant-panel')?.getBoundingClientRect()
      if (assistant && assistant.left > box.left + box.width * 0.45) right = Math.min(right, assistant.left - 14)
      if (sidebar) {
        const rect = sidebar.getBoundingClientRect()
        if (rect.width > 0 && rect.right > left && rect.right < box.left + box.width * 0.55) {
          left = Math.max(left, rect.right + 14)
        }
      }
      if (detailOpen) {
        const card = page?.querySelector<HTMLElement>('.pw-detail-bar')
        if (card) {
          const rect = card.getBoundingClientRect()
          if (rect.height > 0) {
            if (rect.bottom < box.top + box.height * 0.62) top = Math.max(top, rect.bottom + 14)
            else right = Math.min(right, rect.left - 14)
          }
        }
      } else {
        const panel = page?.querySelector<HTMLElement>('.live-pathway-card')
        if (panel) {
          const rect = panel.getBoundingClientRect()
          if (rect.width > 0 && rect.height > 0) {
            if (rect.left > box.left + box.width * 0.5) right = Math.min(right, rect.left - 16)
            else if (rect.top > box.top + box.height * 0.45) bottom = Math.min(bottom, rect.top - 12)
          }
        }
      }
      if (right - left < 120) {
        left = box.left
        right = box.right
      }
      if (bottom - top < 100) {
        top = box.top
        bottom = box.bottom
      }
      const padX = Math.min(36, Math.max(12, box.width * 0.018))
      left += padX
      right -= padX
      top += 10
      bottom -= 10
      if (right <= left || bottom <= top) return
      const bounds = [box.width, box.height, left, right, top, bottom].join(',')
      if (bounds === lastBounds) return
      lastBounds = bounds
      if (restoreStep.current && beforeStep.current) {
        cameraRef.current = beforeStep.current.camera
        zoomScaleRef.current = beforeStep.current.zoom
        setCamera(cameraRef.current)
        setZoomScale(zoomScaleRef.current)
        beforeStep.current = null
        restoreStep.current = false
        return
      }
      const xs = points.map((point) => point.x)
      const ys = points.map((point) => point.y)
      // Reserve room for the labels drawn under each node (up to 16 chars wide).
      const worldLeft = Math.min(...xs) - 11
      const worldRight = Math.max(...xs) + 11
      const worldTop = Math.min(...ys) - 3
      const worldBottom = Math.max(...ys) + 14
      const worldWidth = Math.max(1, worldRight - worldLeft)
      const worldHeight = Math.max(1, worldBottom - worldTop)
      const zoom = Math.max(0.16, Math.min(step ? HOME_INITIAL_ZOOM * 2 : HOME_INITIAL_ZOOM,
        (right - left) / (unit * worldWidth),
        (bottom - top) / (unit * worldHeight)))
      zoomScaleRef.current = zoom
      setZoomScale(zoom)
      const center = { x: (worldLeft + worldRight) / 2, y: (worldTop + worldBottom) / 2 }
      const target = {
        x: ((left + right) / 2 - offsetX) / unit,
        y: ((top + bottom) / 2 - offsetY) / unit,
      }
      focusCameraOnPoint(center, target)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(svg)
    const page = svg.closest('.home-map-page')
    const targets = [
      page?.querySelector<HTMLElement>('.pw-detail-bar'),
      page?.querySelector<HTMLElement>('.live-pathway-card'),
      page?.querySelector<HTMLElement>('.graph-filter-sidebar'),
    ].filter((element): element is HTMLElement => Boolean(element))
    targets.forEach((element) => observer.observe(element))
    return () => observer.disconnect()
  }, [pathwayFitActive, pathwaySession, detailOpen, pathwayDetail?.card.pathwayId, filtersOpen, assistantFocus])
  /** Build a synthetic pathway card for a chain the user traced by clicking, so
   *  the traced route can be highlighted and returned exactly like a server card.
   *  Steps resolve against the session union graph's real pair/edge ids. */
  const makeTracedCard = (chain: string[]): HomePathwayCard => {
    const steps = Math.max(chain.length - 1, 0)
    const edgeIds: string[] = []
    const edgeGroupIds: string[] = []
    const segments: { sourceCompoundId: string; targetCompoundId: string; edgeId: string | null; edgeGroupId: string | null }[] = []
    for (let index = 0; index < steps; index += 1) {
      const from = chain[index]
      const to = chain[index + 1]
      // 按无向 key 查：一条线代表一对化合物，走向与之相反的一步同样落在它上面。
      // 推入**全部** edgeGroupIds（而非只有主导方向）——否则与主导方向相反的这一步
      // `groupId` 为 null，酶就没了，「下载路线」会少一步。
      const pair = viewModel.pairs.find((p) => p.key === canonicalCompoundPairKey(from, to))
      const singleId = pair && !pair.edgeGroupId ? pair.edges[0]?.edgeId ?? pair.edgeIds[0] ?? null : null
      const groupId = pair?.edgeGroupId ?? null
      if (singleId) edgeIds.push(singleId)
      if (pair) edgeGroupIds.push(...pair.edgeGroupIds)
      segments.push({ sourceCompoundId: from, targetCompoundId: to, edgeId: singleId, edgeGroupId: groupId })
    }
    return {
      pathwayId: `TRACE_${chain.join('_')}`,
      summary: chain.map((id) => compoundName(id)).join(' → '),
      compoundIds: chain.slice(),
      edgeIds,
      edgeGroupIds,
      segments,
      stepCount: steps,
      score: null,
      graph: null,
    }
  }
  const sameCompoundChain = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index])
  const trimmedSearchValue = normalizeLookup(searchValue)
  const [history, setHistory] = useState<string[]>(() => {
    try {
      const items = JSON.parse(localStorage.getItem('atlas.recent') || '[]')
      return Array.isArray(items) ? items.filter((item) => typeof item === 'string').slice(0, 6) : []
    } catch { return [] }
  })
  const remember = (query: string) => {
    const next = query ? [query, ...history.filter((item) => item !== query)].slice(0, 6) : []
    setHistory(next)
    try { localStorage.setItem('atlas.recent', JSON.stringify(next)) } catch { /* session only */ }
  }
  const [suggestionError, setSuggestionError] = useState(false)
  const [retrySuggestions, setRetrySuggestions] = useState(0)
  const [activeSuggestion, setActiveSuggestion] = useState(-1)
  const kindLabels = zh ? { compound: '化合物', enzyme: '酶', reaction: '反应', pathway: '通路' }
    : { compound: 'Compounds', enzyme: 'Enzymes', reaction: 'Reactions', pathway: 'Pathways' }
  const localSearchSuggestions = useMemo(
    () => buildHomeSearchSuggestions(trimmedSearchValue, graph, viewModel.pairs, searchFilter),
    [trimmedSearchValue, graph, viewModel.pairs, searchFilter],
  )
  const visibleSearchSuggestions = useMemo(() => {
    const all = [...localSearchSuggestions, ...librarySuggestions]
    return (['compound', 'enzyme', 'reaction'] as const).flatMap((kind) => {
      if (searchFilter !== 'all' && searchFilter !== kind) return []
      const unique = new Map<string, HomeSearchSuggestion>()
      for (const item of all) {
        if (item.kind !== kind) continue
        const key = item.nodeId || item.enzymeId || item.reactionId || item.id
        if (!unique.has(key)) unique.set(key, item)
      }
      return [...unique.values()].slice(0, searchFilter === 'all' ? 4 : 10)
    })
  }, [localSearchSuggestions, librarySuggestions, searchFilter])
  const spellingHint = useMemo(() => {
    const word = trimmedSearchValue.toLowerCase()
    if (visibleSearchSuggestions.length || !/^[a-z-]{4,40}$/.test(word)) return
    return viewModel.nodes.find(({ name }) => {
      const candidate = name.toLowerCase()
      if (Math.abs(candidate.length - word.length) > 1) return false
      let index = 0
      while (index < word.length && word[index] === candidate[index]) index++
      return word.slice(index + 1) === candidate.slice(index + 1)
        || word.slice(index) === candidate.slice(index + 1)
        || word.slice(index + 1) === candidate.slice(index)
    })?.name
  }, [trimmedSearchValue, visibleSearchSuggestions, viewModel.nodes])
  const showSearchSuggestions = searchFocused && (trimmedSearchValue.length > 0 || history.length > 0)
  const detailPanelStyle: CSSProperties | undefined = panelPosition
    ? { left: `clamp(8px, ${panelPosition.x}px, 100% - var(--detail-width) - 12px)`, right: 'auto', '--drag-top': `${panelPosition.y}px` } as CSSProperties
    : undefined
  const panelStyle: CSSProperties | undefined = panelPosition
    ? { left: panelPosition.x, top: panelPosition.y, right: 'auto', bottom: 'auto' }
    : undefined

  useEffect(() => {
    setLibrarySuggestions([])
    setSuggestionError(false)
    setActiveSuggestion(-1)
    if (!searchFocused || !trimmedSearchValue) {
      setLibrarySearchLoading(false)
      return
    }
    let cancelled = false
    setLibrarySearchLoading(true)
    const timer = window.setTimeout(async () => {
      const rhea = asRheaId(trimmedSearchValue.toLowerCase())
      const compounds = !rhea && ['all', 'compound'].includes(searchFilter)
      const enzymes = ['all', 'enzyme'].includes(searchFilter) || Boolean(rhea)
      const [names, records] = await Promise.allSettled([
        compounds ? suggestCompounds(trimmedSearchValue, 8) : Promise.resolve([]),
        enzymes ? searchApiEntries({ q: trimmedSearchValue, pageSize: 8, sourceTypes: searchSet }) : Promise.resolve([]),
      ])
      if (cancelled) return
      const results: HomeSearchSuggestion[] = []
      if (names.status === 'fulfilled') {
        for (const item of names.value) {
          results.push({ kind: 'compound', title: item.name, id: 'compound:' + item.compoundId,
            nodeId: item.compoundId, subtitle: item.chebiId || item.compoundId })
        }
      }
      if (records.status === 'fulfilled') {
        if (rhea && records.value.length) {
          results.push({ kind: 'reaction', id: rhea, reactionId: rhea.toUpperCase(),
            title: rhea.toUpperCase(), subtitle: zh ? '查看关联酶' : 'View associated enzymes' })
        }
        for (const item of records.value) {
          if (item.kind !== 'enzyme') continue
          results.push({ id: 'library:enzyme:' + item.id, kind: 'enzyme', title: item.name,
            subtitle: [item.subtitle, item.species].filter(Boolean).join(' · ') || item.id,
            enzymeId: item.id, entity: item })
        }
      }
      setSuggestionError(names.status === 'rejected' || records.status === 'rejected')
      setLibrarySuggestions(results)
      setLibrarySearchLoading(false)
    }, 220)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [searchFilter, trimmedSearchValue, searchSet, searchFocused, retrySuggestions])

  const focusCameraOnPoint = (point: Point, target: Point = { x: 58, y: 56 }) => {
    const zoom = zoomScaleRef.current
    const nextCamera = {
      x: target.x - HOME_VIEWBOX_WIDTH / 2 - zoom * (point.x - HOME_VIEWBOX_WIDTH / 2),
      y: target.y - HOME_VIEWBOX_HEIGHT / 2 - zoom * (point.y - HOME_VIEWBOX_HEIGHT / 2),
    }
    setCamera(nextCamera)
    cameraRef.current = nextCamera
  }

  const focusCameraOnNode = (compoundId: string, target: Point = { x: 38, y: 54 }) => {
    const point = positionsRef.current[compoundId]
    if (point) focusCameraOnPoint(point, target)
  }

  const expandFromNodeAtEdge = async (nodeId: string, direction: ExpansionDirection) => {
    if (expandingRef.current) return
    if (scopeActive) return
    const currentGraph = graphRef.current
    if (!currentGraph) return
    const expansionKey = `${nodeId}:${direction}`
    if (expansionKeysRef.current.has(expansionKey)) return
    expandingRef.current = true
    expansionKeysRef.current.add(expansionKey)
    setMapExpanding(true)
    try {
      const payload = await loadHomeGraph({ centerCompoundId: nodeId, depth: 1, limitNodes: HOME_EXPANSION_LIMIT, sourceTypes: searchSet })
      if (graphRef.current !== currentGraph) return
      const merged = mergeHomeGraph(currentGraph, payload)
      const previousPositionCount = Object.keys(positionsRef.current).length
      const nextPositions = addExpansionPositions(positionsRef.current, payload, nodeId, direction)
      const addedCount = Object.keys(nextPositions).length - previousPositionCount
      graphRef.current = merged
      positionsRef.current = nextPositions
      setGraph(merged)
      setPositions(nextPositions)
      setSearchFeedback(zh ? (addedCount ? `已新增 ${addedCount} 个化合物` : '附近没有更多化合物') : addedCount > 0 ? `Expanded around ${compoundName(nodeId)} (+${addedCount})` : `No new compounds beyond ${compoundName(nodeId)}`)
    } catch (err) {
      console.error('[map] expand failed', err)
      setMapSearchFeedbackError(t('Unable to expand this map area.'))
    } finally {
      expandingRef.current = false
      setMapExpanding(false)
    }
  }

  const maybeExpandNodeAtViewportEdge = (nodeId: string) => {
    const point = positionsRef.current[nodeId]
    if (!point) return
    const direction = getNodeExpansionDirection(point, cameraRef.current, zoomScaleRef.current)
    if (direction) void expandFromNodeAtEdge(nodeId, direction)
  }

  // 拖动/缩放进行中:绕过 React,把最新 transform 直接写到 <g> 上(每帧最多一次)。
  const applyCameraTransform = () => {
    const layer = cameraLayerRef.current
    if (!layer) return
    syncCamera(cameraRef.current, zoomScaleRef.current)
    const pan = panRef.current
    if (pan?.moved) {
      const dx = cameraRef.current.x - pan.originCamera.x
      const dy = cameraRef.current.y - pan.originCamera.y
      const scale = 0.055 / (zoomScaleRef.current * (1 + Math.hypot(dx, dy) / 22))
      layer.querySelectorAll<SVGGElement>('[data-depth]').forEach(group => {
        const offset = Number(group.dataset.depth) * scale
        group.style.translate = `${dx * offset}px ${dy * offset}px`
      })
    }
  }
  const scheduleCameraTransform = () => {
    if (cameraFrameRef.current !== null) return
    cameraFrameRef.current = requestAnimationFrame(() => {
      cameraFrameRef.current = null
      applyCameraTransform()
    })
  }

  const moveOverview = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = overviewDrag.current
    if (!overview || !drag || drag.pointerId !== event.pointerId) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(drag.inverse)
    const centerX = point.x - drag.grab.x
    const centerY = point.y - drag.grab.y
    cameraRef.current = {
      x: (HOME_VIEWBOX_WIDTH / 2 - centerX) * zoomScaleRef.current,
      y: (HOME_VIEWBOX_HEIGHT / 2 - centerY) * zoomScaleRef.current,
    }
    scheduleCameraTransform()
  }

  const startOverview = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || overviewDrag.current) return
    const matrix = event.currentTarget.getScreenCTM()
    const frame = overviewWindowRef.current
    if (!matrix || !frame) return
    const inverse = matrix.inverse()
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse)
    const grab = event.target === frame
      ? {
          x: point.x - HOME_VIEWBOX_WIDTH / 2 + cameraRef.current.x / zoomScaleRef.current,
          y: point.y - HOME_VIEWBOX_HEIGHT / 2 + cameraRef.current.y / zoomScaleRef.current,
        }
      : { x: 0, y: 0 }
    overviewDrag.current = { pointerId: event.pointerId, inverse, grab }
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.target !== frame) moveOverview(event)
  }

  const finishOverview = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (overviewDrag.current?.pointerId !== event.pointerId) return
    overviewDrag.current = null
    setCamera(cameraRef.current)
    scheduleCameraTransform()
  }

  useEffect(() => () => {
    if (cameraFrameRef.current !== null) cancelAnimationFrame(cameraFrameRef.current)
    if (nodeFrameRef.current !== null) cancelAnimationFrame(nodeFrameRef.current)
    if (zoomCommitTimerRef.current !== null) window.clearTimeout(zoomCommitTimerRef.current)
  }, [])

  const handleMapPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    panRef.current = {
      viewport: event.currentTarget.getBoundingClientRect(),
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originCamera: cameraRef.current,
      moved: false,
      startedOnBackground: event.target instanceof SVGRectElement && event.target.classList.contains('home-map-pan-layer'),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handleMapPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (nodeDragRef.current) {
      updateNodeDrag(event.pointerId, event.clientX, event.clientY)
      return
    }
    const panState = panRef.current
    const svg = svgRef.current
    if (!panState || panState.pointerId !== event.pointerId || !svg) return
    const rect = panState.viewport
    const deltaX = ((event.clientX - panState.startClientX) / Math.max(rect.width, 1)) * HOME_VIEWBOX_WIDTH
    const deltaY = ((event.clientY - panState.startClientY) / Math.max(rect.height, 1)) * HOME_VIEWBOX_HEIGHT
    if (Math.abs(deltaX) > 0.8 || Math.abs(deltaY) > 0.8) {
      if (!panState.moved) svg.classList.add('is-dragging')
      panState.moved = true
    }
    const nextCamera = { x: panState.originCamera.x + deltaX, y: panState.originCamera.y + deltaY }
    cameraRef.current = nextCamera
    // 不 setCamera:每帧一次全树重渲染就是拖动起来闪的根源。手势结束统一 commit。
    scheduleCameraTransform()
  }

  const finishMapPan = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (nodeDragRef.current) {
      finishNodeDragByPointer(event.pointerId)
      return
    }
    const panState = panRef.current
    if (!panState || panState.pointerId !== event.pointerId) return
    panRef.current = null
    event.currentTarget.classList.remove('is-dragging')
    cameraLayerRef.current?.querySelectorAll<SVGGElement>('[data-depth]').forEach(group => {
      group.style.removeProperty('translate')
    })
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    // 手势只 commit 这一次整树重渲染;JSX 的 transform 读的是 ref,值与 DOM 里已写的一致。
    setCamera(cameraRef.current)
    if (!panState.moved && panState.startedOnBackground) clearPairSelection()
  }

  const handleNodePointerDown = (event: ReactPointerEvent<SVGCircleElement>, node: NodeCard, point: Point) => {
    if (event.button !== 0) return
    event.stopPropagation()
    nodeDragRef.current = {
      connectedPairs: viewModel.pairs.filter(pair => pair.sourceId === node.compoundId || pair.targetId === node.compoundId),
      pointerId: event.pointerId,
      nodeId: node.compoundId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originPoint: point,
      moved: false,
    }
    setActiveNodeDragId(node.compoundId)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const updateNodeDrag = (pointerId: number, clientX: number, clientY: number) => {
    const dragState = nodeDragRef.current
    const svg = svgRef.current
    if (!dragState || dragState.pointerId !== pointerId || !svg) return false
    const delta = svgPointerDelta(svg, dragState.startClientX, dragState.startClientY, clientX, clientY, zoomScaleRef.current)
    if (!dragState.moved && (Math.abs(delta.x) > 0.35 || Math.abs(delta.y) > 0.35)) {
      dragState.moved = true
      positionsRef.current = { ...positionsRef.current }
      if (!traceChain && !selectedPairKey) {
        setSelectedNodeId(null)
        setSelectedPairKey(null)
        setExpandedEdges([])
        setSelectedEdgeIds([])
        setActivePathway(null)
        setSelectedLibraryItem(null)
      }
    }
    const nextPoint = {
      x: dragState.originPoint.x + delta.x,
      y: dragState.originPoint.y + delta.y,
    }
    if (!dragState.moved) return true
    positionsRef.current[dragState.nodeId] = nextPoint
    if (nodeFrameRef.current === null) {
      nodeFrameRef.current = requestAnimationFrame(() => {
        nodeFrameRef.current = null
        const point = positionsRef.current[dragState.nodeId]
        if (!point) return
        nodeElementsRef.current.get(dragState.nodeId)?.setAttribute('transform', `translate(${point.x} ${point.y})`)
        dragState.connectedPairs.forEach((pair) => {
          const source = positionsRef.current[pair.sourceId]
          const target = positionsRef.current[pair.targetId]
          const element = edgeElementsRef.current.get(pair.key)
          if (!source || !target || !element) return
          element.querySelectorAll<SVGPathElement>('path[data-offset]').forEach((path) => {
            path.setAttribute('d', edgePath(source, target, Number(path.dataset.offset)))
          })
          element.querySelectorAll<SVGGElement>('[data-flow-offset]').forEach(mark => {
            mark.setAttribute('transform', flowTransform(source, target, Number(mark.dataset.flowOffset)))
          })
          const hits = enzymeHitsRef.current
          if (hits?.dataset.pair === pair.key) {
            const bands = hits.querySelectorAll('path')
            bands.forEach((band, index) => {
              band.setAttribute('d', enzymeBandPath(source, target, index, bands.length))
            })
          }
          element.querySelectorAll<SVGTextElement>('text[data-offset]').forEach((label) => {
            const offset = Number(label.dataset.offset)
            label.setAttribute('x', String((source.x + target.x) / 2 + offset * 0.34))
            label.setAttribute('y', String((source.y + target.y) / 2 + offset * 0.45 - Number(label.dataset.labelGap)))
          })
        })
      })
    }
    return true
  }

  const finishNodeDragByPointer = (pointerId: number) => {
    const dragState = nodeDragRef.current
    if (!dragState || dragState.pointerId !== pointerId) return false
    if (nodeFrameRef.current !== null) {
      cancelAnimationFrame(nodeFrameRef.current)
      nodeFrameRef.current = null
    }
    nodeDragRef.current = null
    setPositions(positionsRef.current)
    setActiveNodeDragId(null)
    if (dragState.moved) {
      maybeExpandNodeAtViewportEdge(dragState.nodeId)
      return true
    }
    handleNodeSelect(dragState.nodeId)
    return true
  }

  const handleNodePointerMove = (event: ReactPointerEvent<SVGCircleElement>) => {
    if (!nodeDragRef.current) return
    event.stopPropagation()
    updateNodeDrag(event.pointerId, event.clientX, event.clientY)
  }

  const finishNodeDrag = (event: ReactPointerEvent<SVGCircleElement>) => {
    if (!nodeDragRef.current) return
    event.stopPropagation()
    if (event.type === 'pointerup') updateNodeDrag(event.pointerId, event.clientX, event.clientY)
    finishNodeDragByPointer(event.pointerId)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const handlePanelPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('button, a, input, textarea, select')) return
    const panel = event.currentTarget.closest('.map-draggable-panel')
    if (!(panel instanceof HTMLElement)) return
    const stage = panel.closest<HTMLElement>('.atlas-live-stage')
    if (!stage) return
    const stageRect = stage.getBoundingClientRect()
    const panelRect = panel.getBoundingClientRect()
    if (stageRect.width < 1 || stageRect.height < 1) return
    const bounds = {
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      width: panelRect.width,
      height: panelRect.height,
      minTop: mapHeaderBottom(stage, stageRect) + 12,
      bottomReserve: panelBottomInset(panel),
    }
    const originPoint = { x: panelRect.left - stageRect.left, y: panelRect.top - stageRect.top }
    panelDragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originPoint,
      bounds,
    }
    setPanelPosition(originPoint)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePanelPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const dragState = panelDragRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) return
    const nextPoint = clampPanelPosition({
      x: dragState.originPoint.x + event.clientX - dragState.startClientX,
      y: dragState.originPoint.y + event.clientY - dragState.startClientY,
    }, dragState.bounds)
    setPanelPosition(nextPoint)
  }

  const finishPanelDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const dragState = panelDragRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) return
    panelDragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  useEffect(() => {
    if (unitsByEdgeId.size !== selectedEdgeIds.length) {
      setSelectedEdgeIds(selectedEdgeIds.filter(id => unitsByEdgeId.has(id)))
    }
    if (!selectedUnits.size) setSelectedOnly(false)
  }, [unitsByEdgeId.size, selectedEdgeIds])

  const selectPair = async (pair: PairEntry, targetEdge?: { edgeId?: string; enzymeId?: string; reactionId?: string }) => {
    const request = ++pairSelectionRequest.current
    setEdgeLoadFailed(false)
    setPanelCollapsed(false)
    setPanelPosition(null)
    setSelectedPairKey(pair.key)
    setExpandedEdges([])
    setExpandedLoading(false)
    setSelectedEdgeIds([])
    setMergedUnit(null)
    setSelectedNodeId(null)
    setActivePathway(null)
    setSelectedLibraryItem(null)
    setHighlightedNodeIds(new Set())
    setSearchFeedback(null)
    setSelectionNonce(value => value + 1)
    let nextEdges: HomeGraphEdge[]
    if (pair.edges.length > 0 && pair.edges.length === pair.count) {
      nextEdges = pair.edges
    } else if (pair.edgeGroupIds.length > 0) {
      setExpandedLoading(true)
      try {
        // 折叠对的两个方向各挂一个 group；当两侧指向同一批记录时（56 对孪生）展开
        // 结果完全一样，所以按 edgeId 去重 —— 不去重面板计数会翻倍。
        const loaded = await Promise.all(pair.edgeGroupIds.map((groupId) => loadExpandedEdgeGroup(groupId, searchSet)))
        const expanded = Array.from(new Map(loaded.flat().map((edge) => [edge.edgeId, edge])).values())
        const edges = pair.reverseSourceId
          ? Array.from(new Map([...pair.edges, ...expanded].map((edge) => [edge.edgeId, edge])).values())
          : expanded
        nextEdges = edges.length > 0 ? edges : pair.edges
      } catch {
        if (request === pairSelectionRequest.current) setEdgeLoadFailed(true)
        return
      } finally {
        if (request === pairSelectionRequest.current) setExpandedLoading(false)
      }
    } else {
      nextEdges = pair.edges
    }
    if (request === pairSelectionRequest.current) commitPairEdges(nextEdges, targetEdge)
  }

  const commitPairEdges = (nextEdges: HomeGraphEdge[], targetEdge?: { edgeId?: string; enzymeId?: string; reactionId?: string }) => {
    const filteredEdges = anyFilterActive ? nextEdges.filter((edge) => homeEdgePasses(edge, activeFilters)) : nextEdges
    if (filteredEdges.length === 0) {
      clearPairSelection()
      return
    }
    const selected = pickTargetEdge(filteredEdges, targetEdge)
    setExpandedEdges(filteredEdges)
    setSelectedEdgeIds(selected ? [selected.edgeId] : [])
  }

  const handlePairClick = async (pair: PairEntry) => {
    // Opening the enzyme stack would displace the results list the trace feeds;
    // leave the trace alone when an edge is clicked mid-trace.
    if (traceChain) {
      showTraceHint('Finish or cancel the trace before inspecting an edge.')
      return
    }
    // While the picker is open the map stays fully operable and NEVER closes it.
    // Clicking a chain edge instead retargets the popup to that step and fans its
    // composite edge out — the "点边" half of the bidirectional linkage.
    if (pickerOpen && pathwayDetail) {
      const index = detailSteps.findIndex(
        (step) => canonicalCompoundPairKey(step.sourceId, step.targetId) === pair.key,
      )
      if (index >= 0) {
        setPickerActiveStep(index)
        return
      }
    }
    await selectPair(pair)
  }

  const clearPairSelection = () => {
    pairSelectionRequest.current += 1
    setExpandedLoading(false)
    setSelectedPairKey(null)
    setExpandedEdges([])
    setSelectedEdgeIds([])
    setSelectedNodeId(null)
    setHighlightedNodeIds(new Set())
    setHighlightedEdgeIds(new Set())
    setHighlightedEdgeGroupIds(new Set())
    setActivePathway(null)
    setSelectedLibraryItem(null)
    setSearchFeedback(null)
    // 合并抽屉跟着它折起来的那条边组走：边组没了，抽屉也必须关掉。
    setMergedUnit(null)
  }

  /** 打开合并单元的抽屉（点合并卡或合并线）。 */
  const openMergedUnit = (unit: ExpandedEdgeGroup) => {
    // 合并线同时也是「该边组被选中」，与点单条边的观感一致。
    if (!multiSelect) setSelectedEdgeIds([unit.representative.edgeId])
    setMergedUnit(unit)
  }

  useEffect(() => {
    // 这个监听挂在 window 上，而地图现在是常驻的 —— 不挡住的话，用户在酶详情页
    // 按 Esc（比如关闭 BLAST 抽屉）就会顺手清掉**看不见的**地图选中，
    // 回来时选中的边/配对莫名其妙没了。
    if (hidden) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (event.target instanceof Element && event.target.closest('dialog, input, textarea, [role="dialog"]')) return
      if (controlsOpen) {
        if (inlineControls) setControlsOpen(false)
        return
      }
      clearPairSelection()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [hidden, controlsOpen, inlineControls])

  const toggleSpeciesFilter = (species: string) => {
    setActiveFilters((prev) => ({
      ...prev,
      species: prev.species.includes(species) ? prev.species.filter((item) => item !== species) : [...prev.species, species],
    }))
  }

  const toggleSourceFilter = (sourceType: string) => {
    setActiveFilters((prev) => ({
      ...prev,
      sourceTypes: prev.sourceTypes.includes(sourceType) ? prev.sourceTypes.filter((item) => item !== sourceType) : [...prev.sourceTypes, sourceType],
    }))
  }

  const setMinScore = (minScore: number) => {
    setActiveFilters((prev) => ({ ...prev, minScore }))
  }

  /** 两档是平级兄弟，各有各的开关；谁都不影响滑块 —— 滑块只认 `showNonMembrane`。 */
  const toggleMembraneLayer = (layer: 'membrane' | 'nonMembrane') => {
    setActiveFilters((prev) => (layer === 'membrane'
      ? { ...prev, showMembrane: !prev.showMembrane }
      : { ...prev, showNonMembrane: !prev.showNonMembrane }))
  }

  const resetActiveFilters = () => {
    setActiveFilters({
      species: [], organismDomain: null, sourceTypes: [], minScore: 0, showMembrane: true, showNonMembrane: true,
    })
    setSpeciesQuery('')
    setSpeciesMenuOpen(false)
  }

  // If the current filters hide every expanded sub-edge of the open selection, drop back to browse state.
  useEffect(() => {
    if (!selectedPairKey || !anyFilterActive || expandedEdges.length === 0) return
    const passing = expandedEdges.filter((edge) => homeEdgePasses(edge, activeFilters))
    if (passing.length === 0) {
      clearPairSelection()
    } else if (passing.length !== expandedEdges.length) {
      setExpandedEdges(passing)
    }
  }, [selectedPairKey, anyFilterActive, expandedEdges, activeFilters])

  // Clearing the filters while a pair is expanded would keep a stale filtered subset;
  // collapse so the next click reloads the full edge set.
  useEffect(() => {
    const wasActive = prevFiltersActiveRef.current
    prevFiltersActiveRef.current = anyFilterActive
    if (wasActive && !anyFilterActive && selectedPairKey && expandedEdges.length > 0) {
      clearPairSelection()
    }
  }, [anyFilterActive, selectedPairKey, expandedEdges])

  // ---- 连星 trace interactions ------------------------------------------
  const clearTraceHintTimer = () => {
    if (traceHintTimerRef.current !== null) {
      window.clearTimeout(traceHintTimerRef.current)
      traceHintTimerRef.current = null
    }
  }
  const showTraceHint = (message: string) => {
    setTraceHint(message)
    clearTraceHintTimer()
    traceHintTimerRef.current = window.setTimeout(() => setTraceHint(null), 3600)
  }
  const stopTrace = () => {
    if (traceView.current) {
      cameraRef.current = traceView.current.camera
      setCamera(traceView.current.camera)
      zoomScaleRef.current = traceView.current.zoom
      setZoomScale(traceView.current.zoom)
      traceView.current = null
    }
    setTraceChain(null)
    setTraceHint(null)
    clearTraceHintTimer()
  }
  /** Enter 连星: anchor on the session start compound and let the user click its
   *  way through direct neighbours. The previous selection is remembered so the
   *  Cancel button can hand the map back to it. */
  const beginTrace = () => {
    if (!pathwaySession || traceChain || !traceStartId) return
    traceView.current = { zoom: zoomScaleRef.current, camera: cameraRef.current }
    preTraceRef.current = { card: activePathway, id: selectedPathwayId }
    setComposerOpen(false)
    setSelectedPairKey(null)
    setSelectedNodeId(null)
    setExpandedEdges([])
    setSelectedEdgeIds([])
    setSelectedLibraryItem(null)
    setHighlightedNodeIds(new Set())
    setHighlightedEdgeIds(new Set())
    setHighlightedEdgeGroupIds(new Set())
    setTraceHint(null)
    setTraceChain([traceStartId])
    // Single-node chain: the start ring anchors where the trace begins.
    setActivePathway(makeTracedCard([traceStartId]))
  }
  const undoTrace = () => {
    if (!traceChain || traceChain.length <= 1) return
    const next = traceChain.slice(0, -1)
    setTraceChain(next)
    setActivePathway(makeTracedCard(next))
    setTraceHint(null)
  }
  /** Leave the trace and restore whatever pathway card was selected when it began. */
  const cancelTrace = () => {
    const prior = preTraceRef.current
    stopTrace()
    preTraceRef.current = { card: null, id: null }
    setActivePathway(prior.card)
    setSelectedPathwayId(prior.id)
  }
  /** The trace reached its endpoint: surface the traced chain as a result card.
   *  If it coincides with a server-returned card, that row is selected instead
   *  of inserting a duplicate. */
  const finishTrace = (chain: string[]) => {
    const card = makeTracedCard(chain)
    const duplicate = pathwaySession?.cards.find((existing) => sameCompoundChain(existing.compoundIds, chain))
    stopTrace()
    if (duplicate) {
      selectPathwayCard(duplicate)
      return
    }
    setPathwaySession((prev) => (prev ? { ...prev, cards: [card, ...prev.cards] } : prev))
    selectPathwayCard(card)
  }
  /** One node click while tracing. Rules: the pick must be a direct visible
   *  out-neighbour of the current last node, and must not already be on the
   *  chain (no loops). Landing on the session end compound finishes the trace. */
  const handleTraceTap = (compoundId: string) => {
    const chain = traceChain
    if (!chain || chain.length === 0) return
    if (chain.includes(compoundId)) {
      showTraceHint('This compound is already on the trace — you cannot loop back to it.')
      return
    }
    if (!traceNextIds?.has(compoundId)) {
      showTraceHint('Pick one of the ringed compounds directly connected to the current one.')
      return
    }
    const next = [...chain, compoundId]
    if (compoundId === traceEndId) {
      finishTrace(next)
      return
    }
    setTraceChain(next)
    setActivePathway(makeTracedCard(next))
    setTraceHint(null)
  }

  const handleNodeSelect = (compoundId: string) => {
    if (traceChain) {
      handleTraceTap(compoundId)
      return
    }
    pairSelectionRequest.current += 1
    setExpandedLoading(false)
    setPanelCollapsed(false)
    setPanelPosition(null)
    setSelectedNodeId(compoundId)
    setSelectedPairKey(null)
    setExpandedEdges([])
    setSelectedEdgeIds([])
    setActivePathway(null)
    setSelectedLibraryItem(null)
    setHighlightedNodeIds(new Set())
    setHighlightedEdgeIds(new Set())
    setHighlightedEdgeGroupIds(new Set())
    setSearchFeedback(null)
    setSelectionNonce(value => value + 1)
  }

  const resetLayout = () => {
    if (!graph) return
    const layout = createHomeLayout(graph)
    setPositions(layout.positions)
    setCamera({ x: 0, y: 0 })
    setSelectedNodeId(null)
    setSelectedPairKey(null)
    setExpandedEdges([])
    setSelectedEdgeIds([])
    setHighlightedNodeIds(new Set())
    setHighlightedEdgeIds(new Set())
    setHighlightedEdgeGroupIds(new Set())
    setActivePathway(null)
    setSelectedLibraryItem(null)
    setSearchFeedback(null)
  }

  const handleSearchSuggestionSelect = async (suggestion: HomeSearchSuggestion) => {
    const query = suggestion.kind === 'reaction' ? suggestion.reactionId ?? suggestion.title
      : suggestion.nodeId ?? suggestion.enzymeId ?? suggestion.title
    remember(suggestion.title)
    setSearchValue(suggestion.title)
    if ((suggestion.nodeId && !positions[suggestion.nodeId]) || (suggestion.kind === 'reaction' && !suggestion.pairKey)) {
      await handleSearchSubmit(query)
      return
    }
    setSearchFocused(false)
    setSelectedLibraryItem(null)
    if (suggestion.kind === 'compound' && suggestion.nodeId) {
      handleNodeSelect(suggestion.nodeId)
      setSearchFeedback(null)
      return
    }

    if ((suggestion.kind === 'reaction' || suggestion.kind === 'enzyme') && suggestion.pairKey) {
      const pair = viewModel.pairs.find((item) => item.key === suggestion.pairKey)
      if (pair) {
        await selectPair(pair, { edgeId: suggestion.edgeId, enzymeId: suggestion.enzymeId, reactionId: suggestion.reactionId })
        setSearchFeedback(null)
        return
      }
    }

    if (suggestion.kind === 'enzyme' && suggestion.enzymeId) {
      await focusLibraryEnzymeSuggestion(suggestion)
      return
    }

    setSearchFeedback(zh ? '此记录暂时没有可展示的关联边。' : 'This result is not connected to the loaded map yet.')
  }

  const focusLibraryEnzymeSuggestion = async (suggestion: HomeSearchSuggestion) => {
    if (suggestion.entity) setSelectedLibraryItem(suggestion.entity)
    if (!suggestion.enzymeId) return
    setMapExpanding(true)
    try {
      const detail = await loadEnzymeDetail(suggestion.enzymeId)
      const reaction = detail.reactions.find((item) => item.substrates.length > 0 && item.products.length > 0)
      if (!reaction) {
        setSearchFeedback(t('Found enzyme: {name}', { name: detail.primaryName }))
        return
      }
      const sourceId = reaction.substrates[0]?.compoundId
      const targetId = reaction.products[0]?.compoundId
      if (!sourceId || !targetId) {
        setSearchFeedback(t('Found enzyme: {name}', { name: detail.primaryName }))
        return
      }

      const payload = await loadHomeGraph({ centerCompoundId: sourceId, depth: 1, limitNodes: HOME_EXPANSION_LIMIT, sourceTypes: searchSet })
      const merged = mergeHomeGraph(graphRef.current, payload)
      const seedPoint = positionsRef.current[sourceId] || {
        x: 42 - cameraRef.current.x,
        y: 54 - cameraRef.current.y,
      }
      const seededPositions = {
        ...positionsRef.current,
        [sourceId]: seedPoint,
      }
      const nextPositions = addExpansionPositions(seededPositions, payload, sourceId, 'right')
      graphRef.current = merged
      positionsRef.current = nextPositions
      setGraph(merged)
      setPositions(nextPositions)

      const pair = findPairForEndpoints(merged, sourceId, targetId)
      if (pair) {
        await selectPair(pair, { enzymeId: suggestion.enzymeId, reactionId: reaction.reactionId })
        setSearchFeedback(t('Focused enzyme: {name}', { name: detail.primaryName }))
      } else {
        setPanelPosition(null)
        setSelectedNodeId(sourceId)
        setSelectedPairKey(null)
        setExpandedEdges([])
        setSelectedEdgeIds([])
        setHighlightedNodeIds(new Set([sourceId, targetId]))
        setHighlightedEdgeIds(new Set())
        setHighlightedEdgeGroupIds(new Set())
        setSelectionNonce(value => value + 1)
        setSearchFeedback(t('Loaded neighborhood for {name}', { name: detail.primaryName }))
      }
    } catch (err) {
      console.error('[map] enzyme locate failed', err)
      setMapSearchFeedbackError(t('Unable to locate this enzyme on the map.'))
    } finally {
      setMapExpanding(false)
    }
  }

  /** Drop the pathway session and, when it was showing its union graph on the
   *  map, hand the browse graph back. Keeps ``searchMode`` untouched so the
   *  caller decides which system owns the surface next. */
  const clearPathwayResults = () => {
    setAssistantFocus(null)
    beforeStep.current = null
    restoreStep.current = false
    stopTrace()
    if (pathwaySession) {
      restoreBrowseGraph()
      browseSnapshotRef.current = null
    }
    // A brand click / mode switch / fresh run exits the in-map detail sub-view too,
    // so a stale single-chain graph can never linger after the session is dropped.
    setPathwayDetail(null)
    setPickerOpen(false)
    preTraceRef.current = { card: null, id: null }
    setPathwaySession(null)
    setSelectedPathwayId(null)
    setActivePathway(null)
    setPathwayError(null)
    setNoResult(false)
    setNoResultMessage(null)
    if (pathwaySearchLoading) cancelMapSearch()
    setHighlightedNodeIds(new Set())
    setHighlightedEdgeIds(new Set())
    setHighlightedEdgeGroupIds(new Set())
    setComposerOpen(true)
  }

  /** Flip the map's top search bar between the enzyme and the pathway system. */
  const switchSearchMode = (mode: 'enzyme' | 'pathway') => {
    if (mode === searchMode) return
    setSearchMode(mode)
    setSearchFocused(false)
    if (mode === 'enzyme') {
      clearPathwayResults()
      // 切模式是用户亲手丢掉通路现场 —— App 里那份「可返回的通路」必须同步作废,
      // 否则导航会留一颗返回按钮, 点回去却是一张没有通路的图。
      onPathwayReady(null)
    }
  }

  const restoreBrowseGraph = () => {
    setFocusMode(null)
    const snapshot = browseSnapshotRef.current
    if (snapshot) {
      graphRef.current = snapshot.graph
      positionsRef.current = snapshot.positions
      setGraph(snapshot.graph)
      setPositions(snapshot.positions)
      setCamera(snapshot.camera)
      cameraRef.current = snapshot.camera
      zoomScaleRef.current = snapshot.zoom
      setZoomScale(snapshot.zoom)
    }
  }

  const clearSearchScope = () => {
    clearPathwayResults()
    restoreBrowseGraph()
    browseSnapshotRef.current = null
    setScopeSearch(null)
    setBlastScope(null)
    setBlastHitMap(new Map())
    setEnzymeScopeHitIds(null)
    setSearchAnchorIds(new Set())
    setNoResult(false)
    setNoResultMessage(null)
    cancelMapSearch()
    setSearchValue('')
    setSearchFocused(false)
    clearPairSelection()
  }

  /** Brand click: hand the parent a chance to reset the app-wide search state
   *  and land on home. The map's own scope/search is dropped by the reset-signal
   *  effect below, so all three brand buttons (map, search, downloads) converge
   *  on one path instead of the map one self-clearing first. */
  const handleBrandHome = () => {
    onResetHome?.()
  }

  // `resetHome` used to clean this map by unmounting it. The map is mounted for
  // the whole session now, so the parent has to say so explicitly — otherwise
  // brand-clicking from the search or downloads page returns to a home map still
  // wearing the last scope. The ref skips the initial nonce.
  const resetHandledRef = useRef(resetNonce)
  useEffect(() => {
    if (resetHandledRef.current === resetNonce) return
    resetHandledRef.current = resetNonce
    // 品牌键是唯一的「从头开始」手势 —— 只有它连草稿一起清。退回首页(规格 `null`)
    // 是「退掉那次检索」, 措辞不同, 所以那边保留输入框。
    pathwayDraftRef.current = emptyPathwayDraft()
    switchSearchMode('enzyme')
    clearSearchScope()
  }, [resetNonce])

  /**
   * 地图检索的竞态闸门。三种检索（关键词 / BLAST scope / 通路）共用一条序号：
   * 任何一次新检索都会 abort 掉还在飞的上一次，并让它的响应作废 —— 否则
   * 连按两次回车时后到的旧响应会把新图覆盖掉。
   */
  const mapSearchControllerRef = useRef<AbortController | null>(null)
  const mapSearchSeqRef = useRef(0)
  const cancelMapSearch = () => {
    mapSearchControllerRef.current?.abort()
    mapSearchControllerRef.current = null
    mapSearchSeqRef.current++
    setPendingSearch(null)
  }
  const beginMapSearch = (kind: NonNullable<typeof pendingSearch>) => {
    setPendingSearch(kind)
    clearPairSelection()
    setScopeSearch(null)
    mapSearchControllerRef.current?.abort()
    const controller = new AbortController()
    mapSearchControllerRef.current = controller
    return { controller, seq: ++mapSearchSeqRef.current }
  }
  const mapSearchIsStale = (seq: number) => mapSearchSeqRef.current !== seq

  const runMapEnzymeSearch = async (query: string) => {
    const task = pathTask?.command.kind === 'locate' && pathTask.command.query === query ? pathTask : null
    const report = (found: boolean) => task?.finish(found
      ? { state: 'done', text: zh ? '已在图谱上高亮「' + query + '」的匹配结果。' : 'Highlighted matches for ' + query + ' on the map.' }
      : { state: 'error', text: zh ? '当前范围内没有可标出的「' + query + '」节点或反应，请检查名称或数据来源。' : 'No nodes or reactions to highlight for ' + query + ' in this scope.' })
    // An enzyme keyword run owns the surface: leave pathway mode, drop any
    // pathway session, then fall back to the browse graph before showing the new result.
    setSearchMode('enzyme')
    clearPathwayResults()
    restoreBrowseGraph()
    const currentGraph = graphRef.current
    if (!currentGraph) return
    const { controller, seq } = beginMapSearch('enzyme')
    // A keyword scope supersedes any BLAST scope currently on the map.
    setBlastScope(null)
    setBlastHitMap(new Map())
    setEnzymeScopeHitIds(null)
    setSearchAnchorIds(new Set())
    setSearchFocused(false)
    setNoResult(false)
    setNoResultMessage(null)
    try {
      const scope = await mapScopeSearch({ q: query, limitNodes: 90, sourceTypes: searchSet, signal: controller.signal })
      if (mapSearchIsStale(seq)) return
      const kind = scope.kind
      const emptyGraph = scope.graph.nodes.length === 0 && scope.graph.edgeGroups.length === 0
      if (kind === 'none' || emptyGraph) {
        report(false)
        setNoResult(true)
        setNoResultMessage({
          key: kind === 'compound' || kind === 'enzyme'
            ? 'Matching records have no reactions to display on the map.'
            : searchSet.length ? 'No records found in the current search scope. Try all sources.'
              : 'Nothing in the database matches "{query}". Try a compound name, enzyme name, or EC number.',
          params: { query },
        })
        return
      }
      if (!browseSnapshotRef.current) {
        browseSnapshotRef.current = { graph: currentGraph, positions: positionsRef.current, camera: cameraRef.current, zoom: zoomScaleRef.current }
      }
      // Keep the returned neighbourhood compact: the layout above is sized for
      // the pan-around browse canvas, so re-fit it to sit inside the viewport.
      // For a compound search the searched compound is pinned to the visual
      // centre (ring + glow + always-on label) — no card over the centre.
      const anchorId = kind === 'compound' ? scope.anchorIds.find((id) => scope.graph.nodes.some((node) => node.compoundId === id)) : null
      const focusId = anchorId || (kind === 'compound' ? scope.graph.nodes[0]?.compoundId : null) || null
      const layout = createHomeLayout(scope.graph)
      const layoutPositions = fitScopeHomePositions(layout.positions, focusId)
      graphRef.current = scope.graph
      positionsRef.current = layoutPositions
      setGraph(scope.graph)
      setPositions(layoutPositions)
      setCamera({ x: 0, y: 0 })
      cameraRef.current = { x: 0, y: 0 }
      setScopeSearch({
        query,
        total: scope.total,
        shown: scope.shown,
        kind,
        anchorLabel: scope.anchorLabel || undefined,
        reactionCount: scope.reactionCount,
      })
      // An enzyme keyword scope knows exactly which enzymes were searched: those
      // ids are the "retrieved" set used to emphasise hit edges over background
      // isoenzymes when a composite edge is expanded. Compound scopes have none.
      setEnzymeScopeHitIds(kind === 'enzyme' ? new Set((scope.enzymeIds || []).filter(Boolean)) : null)
      if (kind === 'compound' && focusId) {
        const anchors = new Set(scope.anchorIds.filter((id) => scope.graph.nodes.some((node) => node.compoundId === id)))
        setHighlightedNodeIds(anchors)
        setSearchAnchorIds(anchors.size ? anchors : new Set([focusId]))
        report(anchors.size > 0)
        setHighlightedEdgeIds(new Set())
        setHighlightedEdgeGroupIds(new Set())
      } else {
        const hitEnzymes = new Set(scope.enzymeIds || [])
        const hitEdges = scope.graph.edges.filter((edge) => hitEnzymes.has(edge.card?.enzymeId || edge.enzymeId))
        const hitGroups = scope.graph.edgeGroups.filter((group) => group.items?.some((item) => hitEnzymes.has(item.enzymeId))
          || group.edgeIds.some((edgeId) => hitEdges.some((edge) => edge.edgeId === edgeId)))
        setHighlightedEdgeIds(new Set(hitEdges.map((edge) => edge.edgeId)))
        setHighlightedEdgeGroupIds(new Set(hitGroups.map((group) => group.edgeGroupId)))
        setHighlightedNodeIds(new Set([...hitEdges, ...hitGroups].flatMap((edge) => [edge.sourceCompoundId, edge.targetCompoundId])))
        report(hitEdges.length > 0 || hitGroups.length > 0)
      }
    } catch (err) {
      if (mapSearchIsStale(seq)) return
      console.error('[map] enzyme search failed', err)
      task?.finish({ state: 'error', text: zh ? '图谱检索失败，请重试。' : 'Map search failed. Please retry.' })
      setMapSearchFeedbackError(t('Map search failed'))
    } finally {
      if (!mapSearchIsStale(seq)) setPendingSearch(null)
    }
  }

  // Scoped subgraph for a completed BLAST run: draw the hit enzymes' reaction
  // neighbourhood through /graph/by-enzymes, exactly like an enzyme keyword
  // scope but driven by the hit id list (kept in E-value order).
  const runBlastScopeSearch = async (session: BlastSession) => {
    setSearchMode('enzyme')
    clearPathwayResults()
    restoreBrowseGraph()
    const currentGraph = graphRef.current
    if (!currentGraph) return
    const { controller, seq } = beginMapSearch('blast')
    setBlastScope(null)
    setSearchAnchorIds(new Set())
    setNoResult(false)
    setNoResultMessage(null)
    try {
      const payload = session.payload
      const enzymeIds = payload.hits.map((hit) => hit.enzymeId)
      const scopeGraph = await loadGraphForEnzymes(enzymeIds, { limitNodes: 90, sourceTypes: searchSet, signal: controller.signal })
      if (mapSearchIsStale(seq)) return
      const emptyGraph = scopeGraph.nodes.length === 0 && scopeGraph.edgeGroups.length === 0
      if (emptyGraph) {
        setBlastHitMap(new Map())
        setNoResult(true)
        setNoResultMessage({ blast: true, key: 'The BLAST hits do not currently have a usable reaction edge to draw on the map.' })
        return
      }
      if (!browseSnapshotRef.current) {
        browseSnapshotRef.current = { graph: currentGraph, positions: positionsRef.current, camera: cameraRef.current, zoom: zoomScaleRef.current }
      }
      clearPairSelection()
      const layout = createHomeLayout(scopeGraph)
      const layoutPositions = fitScopeHomePositions(layout.positions, null)
      graphRef.current = scopeGraph
      positionsRef.current = layoutPositions
      setGraph(scopeGraph)
      setPositions(layoutPositions)
      setCamera({ x: 0, y: 0 })
      cameraRef.current = { x: 0, y: 0 }
      setEnzymeScopeHitIds(null)
      // Best E-value per hit enzyme (hits arrive E-value-sorted, so first wins).
      const hitMap = new Map<string, BlastHit>()
      payload.hits.forEach((hit) => {
        if (!hitMap.has(hit.enzymeId)) hitMap.set(hit.enzymeId, hit)
      })
      setBlastHitMap(hitMap)
      setBlastScope({
        sessionId: session.id,
        queryLength: payload.queryLength,
        searchedSubjects: payload.searchedSubjects,
        threshold: payload.threshold,
        hits: payload.hits.length,
      })
    } catch (err) {
      if (mapSearchIsStale(seq)) return
      console.error('[map] blast scope failed', err)
      setBlastScope(null)
      setBlastHitMap(new Map())
      setEnzymeScopeHitIds(null)
      setMapSearchFeedbackError(t('Unable to draw the BLAST hits on the map.'))
    } finally {
      if (!mapSearchIsStale(seq)) setPendingSearch(null)
    }
  }

  /** 撤掉地图上这次检索, 并且把 URL 上那条记录一起退掉 —— 否则刷新会把它复活。
   *  没接 App 时(独立用这个组件)退回本地清理。 */
  const clearSearchEverywhere = () => {
    clearSearchScope()
    // 关掉结果卡是一次明确的「不要这次检索了」: 停放副本与返回按钮一起退场,
    // 不为第二份地图实例和一颗失效的返回按钮付钱。
    onPathwayReady(null)
    if (onMapSearch) onMapSearch(null)
  }

  const handleSearchSubmit = async (value = searchValue) => {
    const trimmed = normalizeLookup(value)
    setSearchFocused(false)
    if (trimmed) remember(value.trim())
    if (!trimmed) {
      if (scopeActive) clearSearchEverywhere()
      return
    }
    // 检索必须成为一条历史记录: 交给 App 写进 URL, 结果由 `mapSearch` 回流。
    if (onMapSearch) {
      onMapSearch({ mode: 'enzyme', query: trimmed, start: '', end: '', via: [] })
      return
    }
    await runMapEnzymeSearch(trimmed)
  }

  /**
   * 检索的唯一入口: 地址栏说什么, 地图就画什么。
   *
   * 三态是这套东西成立的关键。从 `/?q=x` 打开 `/enzymes/X` 时规格变成
   * `undefined`(不是首页, 无信号), 于是后退回 `/?q=x` 规格没变、结果原样还在;
   * 再退一步到 `/` 规格才变成 `null`, 这时才清场。把两者合并就没法同时表达
   * 「打开酶详情页别清」和「退回裸首页要清」。
   *
   * `mapSearchNonce` 只补 URL 表达不了的那一种: 同一个词连按两次回车时目标
   * URL 与当前地址相同, `navigate` 提前 return, 光看规格发现不了第二次。
   */
  useEffect(() => {
    if (mapSearch === undefined) return
    const key = mapSearchKey(mapSearch)
    const nonce = mapSearchNonce ?? 0
    if (appliedMapSearchRef.current?.key === key && appliedMapSearchRef.current.nonce === nonce) return
    // Opening an empty pathway form needs no graph data. Actual searches wait for the graph.
    const composing = mapSearch?.mode === 'pathway' && !mapSearch.start && !mapSearch.end && !mapSearch.via.length
    if (!composing && (loading || mapExpanding || !graph || graph.nodes.length === 0)) return
    appliedMapSearchRef.current = { key, nonce }
    setMapSearchTransitioning(false)
    if (mapSearch === null) {
      clearSearchScope()
      return
    }
    // Pathway mode has no query to run — it opens the composer, which is where
    // a chain is actually described (start / waypoints / end).
    if (mapSearch.mode === 'pathway') {
      if (composing) {
        // 只有 `?mode=pathway`: 打开描述新链的输入框。以前靠地图被卸载来得到一个空
        // composer；地图常驻之后不清的话，从酶详情页点「Pathway」回来会看到上一次的
        // 结果列表加一个折叠的启动器, 而不是用来描述新链的输入框。
        // `clearPathwayResults` 末尾会把 composer 打开。草稿**不**跟着清: 后退也会
        // 落到这条 URL 上(跑完是 `?mode=pathway&start=…`, 再退一步就是它), 清掉就
        // 等于把刚描述的那条链扔了 —— 那正是这轮要修的东西。
        clearPathwayResults()
        setSearchMode('pathway')
        return
      }
      // 草稿为空才拿 URL 回填: composer 手上的 `text` 是人读的化合物名, 而 URL 里存
      // 的是交给服务端的 token(`CHEBI:60374`). 有草稿时以 composer 为准, 否则会把
      // 好名字换成 token。空草稿只出现在深链 / 分享链接 / 新标签页。
      const draft = pathwayDraftRef.current
      if (pathTask?.command.kind === 'search' || (!draft.start.text && !draft.end.text && draft.vias.length === 0)) {
        pathwayDraftRef.current = {
          start: { id: null, text: mapSearch.start },
          end: { id: null, text: mapSearch.end },
          vias: mapSearch.via.map((token) => ({ id: null, text: token })),
        }
      }
      // token 原样回放 —— 与 composer 交给 API 的是同一个契约(服务端自己解析
      // id / 裸 ChEBI 号 / 化合物名), 所以 `pathwaySession.query` 的标签也一模一样。
      onPathwayReady(null)
      void runPathwaySearch({
        startCompoundId: mapSearch.start,
        endCompoundId: mapSearch.end,
        viaCompoundIds: mapSearch.via,
      })
      return
    }
    setSearchMode('enzyme')
    setSearchValue(mapSearch.query)
    void runMapEnzymeSearch(mapSearch.query)
  }, [mapSearch, mapSearchNonce, loading, mapExpanding, graph])

  useLayoutEffect(() => {
    if (mapSearch === undefined) {
      setMapSearchTransitioning(false)
      return
    }
    const pending = appliedMapSearchRef.current?.key !== mapSearchKey(mapSearch)
      || appliedMapSearchRef.current?.nonce !== (mapSearchNonce ?? 0)
    setMapSearchTransitioning(pending)
  }, [mapSearch, mapSearchNonce])

  // Same hand-off for a completed BLAST run: scope the map to the hit enzymes.
  //
  // 这个交接让 App push 了一条裸 `/`（`goTo('home')`），所以上面的 route effect
  // 会看到规格从「有」变成 `null` 并顺手 `clearSearchScope()` —— 看起来会把自己
  // 刚画好的 BLAST scope 抹掉。实际不会: 两个 effect 在**同一次 commit** 里按声明
  // 顺序跑, route effect 在前, 本 effect 在后, 它的 `runBlastScopeSearch` 覆盖
  // 前者清掉的那个 scope。`setAutoBlastScope` 与 `goTo('home')` 在同一个事件处理器
  // 里被调用（React 批处理），两者永远同进同出。
  useEffect(() => {
    if (!autoBlastScope || !blastSession) return
    if (blastSession.id !== autoBlastScope.sessionId) return
    if (autoBlastHandledRef.current === autoBlastScope.nonce) return
    if (loading || mapExpanding || !graph || graph.nodes.length === 0) return
    autoBlastHandledRef.current = autoBlastScope.nonce
    setSearchMode('enzyme')
    void runBlastScopeSearch(blastSession)
    onAutoBlastScopeConsumed?.()
  }, [autoBlastScope, blastSession, loading, mapExpanding, graph])

  /** Single-select one returned pathway card: clear any node/pair popover so the
   *  results list is the only floating panel, then highlight its chain on the map. */
  const selectPathwayCard = (card: HomePathwayCard) => {
    setAssistantFocus(null)
    beforeStep.current = null
    // Choosing a returned row is an explicit exit from 连星: stop tracing and
    // highlight the picked card instead of the in-progress chain.
    if (traceChain) stopTrace()
    setSelectedPairKey(null)
    setSelectedNodeId(null)
    setExpandedEdges([])
    setSelectedEdgeIds([])
    setSelectedLibraryItem(null)
    setActivePathway(card)
    setSelectedPathwayId(card.pathwayId)
    // Pathway emphasis is driven solely by activePathway (chain nodes via
    // compoundIds + edges via the pair-step keys). Do NOT fill the generic
    // .highlighted scope sets here: they match per-enzyme-edge ids, which one
    // enzyme row can share across several compound pairs, so filling them would
    // re-introduce the sibling-edge bleed this fix removes.
    setHighlightedNodeIds(new Set())
    setHighlightedEdgeIds(new Set())
    setHighlightedEdgeGroupIds(new Set())
    setSearchFeedback(null)
  }

  /** Open the in-map single-route detail sub-view for one returned card. Swaps
   *  the map to the card's own chain graph (double-writing ref/state), keeping a
   *  snapshot of the union-results view so "返回结果" restores it exactly. */
  const openPathwayDetail = (card: HomePathwayCard) => {
    if (!pathwaySession) return
    setAssistantFocus(null)
    beforeStep.current = null
    // Opening a route detail is an explicit exit from 连星.
    if (traceChain) stopTrace()
    const chainGraph = buildPathwayChainGraph(card, pathwaySession.graph)
    if (chainGraph.nodes.length === 0) return
    const chainPositions = pathwayChainPositions(card.compoundIds)
    // Snapshot the union view before swapping. Points are never mutated after a
    // set, so a shallow copy of the positions map is a safe restore point.
    const restore = {
      graph: graphRef.current ?? pathwaySession.graph,
      positions: { ...positionsRef.current },
      camera: { ...cameraRef.current },
      zoom: zoomScaleRef.current,
    }
    clearPairSelection()
    setSelectedPathwayId(null)
    graphRef.current = chainGraph
    positionsRef.current = chainPositions
    setGraph(chainGraph)
    setPositions(chainPositions)
    setCamera({ x: 0, y: 0 })
    cameraRef.current = { x: 0, y: 0 }
    setPathwayDetail({ card, graph: chainGraph, chain: card.compoundIds, restore })
    setPickerOpen(false)
    // Highlight the chain via the existing activePathway emphasis (pair-step keys
    // are computed purely from compoundIds, so they work on the swapped graph).
    setActivePathway(card)
    setSearchFeedback(null)
  }

  /** Leave the detail sub-view: hand the union-results view back exactly as the
   *  user left it and re-highlight the card that was being viewed. */
  const closePathwayDetail = () => {
    const detail = pathwayDetail
    if (!detail) return
    graphRef.current = detail.restore.graph
    positionsRef.current = detail.restore.positions
    cameraRef.current = detail.restore.camera
    zoomScaleRef.current = detail.restore.zoom
    setGraph(detail.restore.graph)
    setPositions(detail.restore.positions)
    setCamera(detail.restore.camera)
    setZoomScale(detail.restore.zoom)
    setPathwayDetail(null)
    setPickerOpen(false)
    clearPairSelection()
    // Re-highlight the card we were viewing if it still belongs to the session.
    if (pathwaySession && pathwaySession.cards.some((item) => item.pathwayId === detail.card.pathwayId)) {
      selectPathwayCard(detail.card)
    }
  }

  /* ---- per-step enzyme picker: single current step, bidirectional with the map ----
   * The picker is NOT a modal: the map stays fully operable and never closes it.
   * ``pickerStepIndex`` (owned here, not in the drawer) is the single source of
   * truth for "which step is active", so both the popup's step-bar chips and a
   * direct chain-edge click on the map switch it. ``pickerGroupEdges`` lazily
   * caches each composite step's per-enzyme fan-out (one round-trip per group) and
   * feeds both the popup candidate list and the map's expanded-edge fan-out. */

  /** Open the picker on step 1 (index 0). Group caches survive across opens. */
  const openPicker = () => {
    if (!pathwayDetail) return
    setPickerStepIndex(0)
    setPickerGroupLoading([])
    setPickerOpen(true)
  }

  /** Close the picker and leave the detail map as a clean gold chain (collapse
   *  whichever step the picker had fanned out). Never called by map interaction. */
  const closePicker = () => {
    setPickerOpen(false)
    setPickerGroupLoading([])
    setSelectedPairKey(null)
    setExpandedEdges([])
    setSelectedEdgeIds([])
    setSelectedNodeId(null)
    setHighlightedNodeIds(new Set())
    setHighlightedEdgeIds(new Set())
    setHighlightedEdgeGroupIds(new Set())
  }

  /** Fan one route step's edge out on the map (reusing the same selectedPairKey +
   *  expandedEdges mechanics as a normal edge click) without touching the drawer.
   *  Composite steps show their per-enzyme edges once ``pickerGroupEdges`` has them;
   *  single-edge steps expand from their own step.edges immediately. */
  const expandPickerStepOnMap = (step: PathwayDetailStep) => {
    const edges = step.groupId ? pickerGroupEdges[step.groupId] : step.edges
    const key = canonicalCompoundPairKey(step.sourceId, step.targetId)
    // 高亮这个 step 落在的那条线（折叠对可能挂着两个 group，只亮 step 自己那个会让
    // 线看着没选中）。
    const pair = viewModel.pairs.find((item) => item.key === key)
    setSelectedPairKey(key)
    setSelectedNodeId(null)
    setHighlightedNodeIds(new Set([step.sourceId, step.targetId]))
    setHighlightedEdgeGroupIds(new Set(pair && pair.edgeGroupIds.length > 0 ? pair.edgeGroupIds : [step.groupId || key]))
    if (!edges || edges.length === 0) {
      setExpandedEdges([])
      setSelectedEdgeIds([])
    } else {
      setExpandedEdges(edges)
      if (key !== selectedPairKey) setSelectedEdgeIds([])
    }
  }

  /** Switch the active step from either the popup's step bar or a map edge click. */
  const setPickerActiveStep = (index: number) => {
    const step = detailSteps[index]
    if (!step) return
    if (index !== pickerStepIndex) setPickerStepIndex(index)
    if (pickerOpen && pathwayDetail) expandPickerStepOnMap(step)
  }

  // Lazy-load the active composite step's per-enzyme edges when the picker first
  // reaches it. Guarded by the requested ref so re-runs / StrictMode don't refetch.
  useEffect(() => {
    if (!pickerOpen || !pathwayDetail) return
    const step = detailSteps[pickerStepIndex]
    if (!step || !step.groupId) return
    const groupId = step.groupId
    if (pickerGroupRequestedRef.current.has(groupId)) return
    pickerGroupRequestedRef.current.add(groupId)
    setPickerGroupLoading((prev) => (prev.includes(groupId) ? prev : [...prev, groupId]))
    loadExpandedEdgeGroup(groupId, searchSet)
      .then((edges) => {
        setPickerGroupEdges((prev) => (prev[groupId] ? prev : { ...prev, [groupId]: edges }))
      })
      .catch(() => {
        // A failed load must not poison the cache forever — allow a retry the next
        // time this step becomes active.
        pickerGroupRequestedRef.current.delete(groupId)
      })
      .finally(() => {
        setPickerGroupLoading((prev) => prev.filter((id) => id !== groupId))
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerOpen, pathwayDetail, detailSteps, pickerStepIndex])

  // Keep the map's selection locked onto the active step while the picker is open:
  // any step change (chip or edge) — or a group fan-out finishing its load — marks
  // that step's source/target and expands its composite edge.
  useEffect(() => {
    if (!pickerOpen || !pathwayDetail) return
    const step = detailSteps[pickerStepIndex]
    if (!step) return
    expandPickerStepOnMap(step)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerOpen, pathwayDetail, detailSteps, pickerStepIndex, pickerGroupEdges])

  /** Run a pathway-mode search. Mirrors runMapEnzymeSearch's ref/state discipline:
   *  restore the browse graph first, swap in the union payload (double-writing
   *  graph/positions/camera), then keep the returned cards + auto-select the first.
   *  Soft business errors (unknown compound / same endpoints / bad range) surface
   *  under the composer rather than replacing the map. */
  const runPathwaySearch = async (payload: PathwayComposerPayload) => {
    const task = pathTask?.command.kind === 'search' ? pathTask : null
    setSearchMode('pathway')
    clearPathwayResults()
    // 提交一条新链即作废旧的保存态; 成功时下面会重新登记, 失败则不留失效按钮。
    onPathwayReady(null)
    restoreBrowseGraph()
    const currentGraph = graphRef.current
    if (!currentGraph) return
    setPathwayError(null)
    setNoResult(false)
    setNoResultMessage(null)
    setBlastScope(null)
    setBlastHitMap(new Map())
    setEnzymeScopeHitIds(null)
    setSearchAnchorIds(new Set())
    const { controller, seq } = beginMapSearch('pathway')
    try {
      const res = await runPathwaySearchApi({
        startCompoundId: payload.startCompoundId,
        endCompoundId: payload.endCompoundId,
        viaCompoundIds: payload.viaCompoundIds,
        maxSteps: 6,
        // Backend caps results at 40; ask for the full window so long routes
        // are not silently dropped from the returned card list.
        limit: 40,
        sourceTypes: searchSet,
        signal: controller.signal,
      })
      if (mapSearchIsStale(seq)) return
      const queryLabel = [payload.startCompoundId, ...payload.viaCompoundIds, payload.endCompoundId].join(' → ')
      if (res.items.length === 0) {
        task?.finish({ text: zh ? '已检索 ' + queryLabel + '。当前范围内未找到 6 步以内的通路。' : 'No pathway within 6 steps in the current scope for ' + queryLabel + '.' })
        setNoResult(true)
        setNoResultMessage({
          reverse: { startCompoundId: payload.endCompoundId, endCompoundId: payload.startCompoundId, viaCompoundIds: [...payload.viaCompoundIds].reverse() },
          key: 'No pathway found from “{start}” to “{end}” within {steps} steps. A connection on the map does not guarantee a reverse reaction.',
          params: { start: payload.startCompoundId, end: payload.endCompoundId, steps: 6 },
        })
        return
      }
      if (!browseSnapshotRef.current) {
        browseSnapshotRef.current = { graph: currentGraph, positions: positionsRef.current, camera: cameraRef.current, zoom: zoomScaleRef.current }
      }
      clearPairSelection()
      const layoutPositions = pathwayUnionPositions(res.items)
      graphRef.current = res.graph
      positionsRef.current = layoutPositions
      setGraph(res.graph)
      setPositions(layoutPositions)
      setCamera({ x: 0, y: 0 })
      cameraRef.current = { x: 0, y: 0 }
      setPathwaySession({ graph: res.graph, cards: res.items, total: res.total, query: queryLabel })
      if (mapSearch?.mode === 'pathway') onPathwayReady({ spec: mapSearch, nonce: mapSearchNonce ?? 0 })
      // Collapse the search console into the condition summary so the union
      // graph + result cards read cleanly; clicking the summary brings it back.
      setComposerOpen(false)
      // Auto-select the shortest chain so the union graph starts with one
      // highlighted pathway; clicking any row switches the highlight.
      const first = res.items[0]
      if (first) selectPathwayCard(first)
      if (task) {
        setAssistantFocus({ card: first })
        task.finish({
          text: zh ? `返回 ${res.items.length} 条通路，已高亮第 1 条（${first.stepCount} 步）。` : `Returned ${res.items.length} routes. Highlighted route 1 (${first.stepCount} steps).`,
          routes: res.items.map(card => card.summary), active: 1, query: queryLabel,
        })
      }
    } catch (err) {
      if (mapSearchIsStale(seq)) return
      task?.finish({ state: 'error', text: err instanceof Error ? err.message : (zh ? '通路检索失败。' : 'Pathway search failed.') })
      setPathwayError(err instanceof Error ? err.message : 'Unable to search pathway.')
    } finally {
      if (!mapSearchIsStale(seq)) setPendingSearch(null)
    }
  }

  // Commands operate on the same ordered cards and camera as the map controls.
  useEffect(() => {
    if (!pathTask || hidden) return
    const { command, finish } = pathTask
    const say = (cn: string, en: string) => finish({ text: zh ? cn : en })
    const done = (cn: string, en: string) => finish({ state: 'done', text: zh ? cn : en })
    if (error || (!loading && graph && !graph.nodes.length)) return say('图谱加载失败，请重试。', 'Unable to load the graph.')
    if (command.kind === 'search' || command.kind === 'locate') return // completed by the map search
    if (!pathwaySession) return say('请先检索一条通路，告诉我起点和终点。', 'Search for a pathway first.')
    const cards = pathwaySession.cards
    const card = pathwayDetail?.card ?? activePathway
    if (command.kind === 'cancelTrace' || (command.kind === 'restore' && traceChain)) {
      if (!traceChain) return say('当前没有正在追踪的通路。', 'Tracing is not active.')
      cancelTrace()
      return done('已退出追踪。', 'Tracing stopped.')
    }
    if (traceChain) return say('请先完成或取消追踪。', 'Finish or cancel tracing first.')
    if (pickerOpen && command.kind !== 'step' && command.kind !== 'restore') {
      return say('请先关闭酶选择面板，以免丢失勾选。', 'Close the enzyme picker first to protect your selection.')
    }
    if (command.kind === 'select') {
      const next = cards[command.number - 1]
      if (!next) return say(`当前只有 ${cards.length} 条候选通路。`, `Only ${cards.length} routes available.`)
      if (pathwayDetail) closePathwayDetail()
      selectPathwayCard(next)
      setAssistantFocus({ card: next })
      return finish({
        text: zh ? `已高亮第 ${command.number} 条通路（${next.stepCount} 步）。` : `Highlighted route ${command.number} (${next.stepCount} steps).`,
        routes: cards.map(item => item.summary), active: command.number, query: pathwaySession.query,
      })
    }
    if (command.kind === 'clear') {
      if (pathwayDetail) closePathwayDetail()
      clearPairSelection()
      setSelectedPathwayId(null)
      setActivePathway(null)
      setAssistantFocus(null)
      beforeStep.current = null
      return done('已取消高亮，保留候选通路。', 'Highlight cleared. Routes retained.')
    }
    if (command.kind === 'back' || (command.kind === 'restore' && !beforeStep.current && pathwayDetail && !pickerOpen)) {
      if (!pathwayDetail) return say('当前已在通路结果页。', 'Already showing the results.')
      closePathwayDetail()
      return done('已返回通路结果。', 'Returned to results.')
    }
    if (command.kind === 'restore') {
      if (beforeStep.current) {
        restoreStep.current = true
        setAssistantFocus(null)
        return done('已恢复放大前的视野。', 'Restored the previous view.')
      }
      if (pickerOpen) return say('请先关闭酶选择面板。', 'Close the enzyme picker first.')
      onPathwayReady(null)
      onMapSearch?.(null)
      return done('已退出通路检索，返回浏览图。', 'Returned to the browsing graph.')
    }
    if (command.kind === 'trace') {
      if (pathwayDetail) closePathwayDetail()
      beginTrace()
      return done('已开始追踪，请在图中点击相邻节点。', 'Tracing started. Pick a neighbouring node.')
    }
    if (!card) return say('请先选择一条通路。', 'Select a route first.')
    if (command.kind === 'detail') {
      if (!pathwayDetail) openPathwayDetail(card)
      return done('正在查看当前通路详情。', 'Showing pathway details.')
    }
    if (command.kind === 'step') {
      const n = command.number
      if (!Number.isInteger(n) || n < 1 || n >= card.compoundIds.length)
        return say(`当前通路共 ${card.stepCount} 步。`, `This route has ${card.stepCount} steps.`)
      beforeStep.current ??= { camera: { ...cameraRef.current }, zoom: zoomScaleRef.current }
      if (pickerOpen) setPickerActiveStep(n - 1)
      setAssistantFocus({ card, step: n })
      const pair = card.compoundIds.slice(n - 1, n + 1).join(' → ')
      done(`已定位第 ${n} 步，${pair}`, `Focused step ${n}, ${pair}`)
    }
  }, [pathTask, hidden, error, loading])

  const focusedChain = assistantFocus && assistantFocus.card === activePathway && !traceChain
    ? assistantFocus.card.compoundIds : undefined
  const focusedStep = focusedChain && assistantFocus?.step
    ? focusedChain.slice(assistantFocus.step - 1, assistantFocus.step + 1) : undefined
  const focusedPair = focusedStep && canonicalCompoundPairKey(focusedStep[0], focusedStep[1])

  const compoundImageUrl = (compound: HomeGraphCompound) => {
    const chebiId = compound.chebiId || compound.compoundId
    if (chebiId?.startsWith('CHEBI:')) return `/api/v1/assets/compounds/${encodeURIComponent(chebiId)}/structure.svg?v=4`
    return compound.structureImageUrl || null
  }
  const searchPlaceholder = zh ? '酶名、化合物、物种或编号' : 'Name or ID'

  const pathwayFocus = !traceChain && (detailOpen || Boolean(pathwaySession))
  const searchAnchor = scopeSearch?.kind === 'compound' ? searchAnchorIds.values().next().value : null
  const focusNodeId = selectedNodeId ?? (focusMode && !selectedPair ? searchAnchor : null) ?? null
  const focus = focusMode ?? (selectedNode || selectedPair ? 'dim' : null)
  const focused = Boolean((focusNodeId || selectedPair) && !traceChain && !pickerOpen && focus !== 'all')
  const fullMap = Boolean(graph && fullMaps.current.has(graph))

  // Discard a late global response after another search, source or selection wins.
  useLayoutEffect(() => {
    fullMapRequest.current++
    setLoadingFullMap(false)
  }, [graph, searchSet, selectedNodeId, selectedPairKey, loading, enzymeSearchLoading, blastLoading, pathwaySearchLoading])

  const changeFocus = async (mode: FocusMode) => {
    const request = ++fullMapRequest.current
    setLoadingFullMap(false)
    if (mode !== 'all' || fullMap || pathwaySession || !graph) {
      if (fullMap) setViewSwitch(value => value + 1)
      setFocusMode(mode)
      return
    }
    setLoadingFullMap(true)
    setSearchFeedback(null)
    try {
      // Both the 90-node search result and the 300-node browse snapshot can
      // omit reactions. Ask for the unrestricted graph within this source set.
      const global = await loadHomeGraph({ limitNodes: null, sourceTypes: searchSet })
      if (request !== fullMapRequest.current || graphRef.current !== graph) return
      if (!global.nodes.length) throw new Error('Empty global graph')
      const merged = mergeHomeGraph(graph, global)
      const layout = createHomeLayout(merged)
      // Keep the search neighbourhood together when the global force layout
      // would scatter its hits across different parts of the canvas.
      if (scopeSearch || blastScope) {
        placeSearchCluster(layout.positions, positionsRef.current, searchAnchorIds)
      }
      fullMaps.current.add(merged)
      graphRef.current = merged
      positionsRef.current = layout.positions
      setGraph(merged)
      setPositions(layout.positions)
      setViewSwitch(value => value + 1)
      setFocusMode('all')
    } catch {
      if (request === fullMapRequest.current) {
        setMapSearchFeedbackError(zh ? '全图加载失败，已保留当前图谱，请重试。' : 'Could not load all nodes. Your current map is unchanged. Please retry.')
      }
    } finally {
      if (request === fullMapRequest.current) setLoadingFullMap(false)
    }
  }
  const { nodes: selectedNeighborIds, direct, branches } = useMemo(() => graphFocus(
    focused && focusNodeId
      ? viewModel.pairs.filter(pair => !anyFilterActive || pairFilterMeta.get(pair.key)?.visible)
      : [],
    focused ? focusNodeId : null, focused ? selectedPair : null,
    (from, to) => directions.get(pairKey(from, to)) === true,
  ), [focused, focusNodeId, selectedPair, viewModel.pairs, anyFilterActive, pairFilterMeta, directions])
  const labelNodes = useMemo(() => focused
    ? viewModel.nodes.filter(node => selectedNeighborIds.has(node.compoundId))
    : viewModel.nodes, [focused, viewModel.nodes, selectedNeighborIds])
  // Reframe only on selection or layout changes. A user's subsequent pan or
  // panel drag must not be undone by a render or late structure image.
  const pairSource = selectedPair?.sourceId
  const pairTarget = selectedPair?.targetId
  useLayoutEffect(() => {
    const svg = svgRef.current
    const panel = compoundPanelRef.current ?? enzymeStackRef.current
    if (!svg || !panel || hidden || panelCollapsed || pickerOpen) return
    const ids = selectedNodeId ? [selectedNodeId] : pairSource && pairTarget ? [pairSource, pairTarget] : []
    let lastArea = ''
    const place = () => {
      if (panelDragRef.current) return
      const area = mapReadingArea(svg, panel)
      const points = ids.map(id => positionsRef.current[id]).filter(Boolean)
      if (!area || !points.length) return
      const { target, unit, width, height } = area
      const key = [target.x, target.y, unit, width, height].join(',')
      if (key === lastArea) return
      lastArea = key
      const [a, b = a] = points
      if (points.length > 1) {
        const zoom = Math.max(0.08, Math.min(zoomScaleRef.current,
          width / (unit * (Math.abs(b.x - a.x) + 26)),
          height / (unit * (Math.abs(b.y - a.y) + 22))))
        zoomScaleRef.current = zoom
        setZoomScale(zoom)
      }
      focusCameraOnPoint({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, target)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(svg)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [selectionNonce, selectedNodeId, pairSource, pairTarget, panelCollapsed, pickerOpen,
    hidden, filtersOpen, scopeFeedbackHeight, searchBandHeight])

  // Fit once per explicit switch. Subsequent panning, zooming and dragging
  // should not snap the camera back to the bounds.
  useLayoutEffect(() => {
    if (appliedViewSwitch.current === viewSwitch) return
    appliedViewSwitch.current = viewSwitch
    const svg = svgRef.current
    const targets = searchAnchorIds.size ? [...searchAnchorIds]
      : selectedNodeId ? [selectedNodeId]
      : selectedPair ? [selectedPair.sourceId, selectedPair.targetId]
      : [...highlightedNodeIds]
    const points = (focus === 'all' && targets.length ? targets : labelNodes.map(node => node.compoundId))
      .map(id => positions[id]).filter(Boolean)
    if (!svg || !points.length) return
    const area = mapReadingArea(svg, compoundPanelRef.current ?? enzymeStackRef.current)
    if (!area) return
    const { target, unit, width, height } = area
    const xs = points.map(p => p.x), ys = points.map(p => p.y)
    const x = Math.min(...xs), y = Math.min(...ys)
    const w = Math.max(...xs) - x, h = Math.max(...ys) - y
    const zoom = focus === 'all' ? HOME_INITIAL_ZOOM : Math.max(0.08, Math.min(HOME_INITIAL_ZOOM,
      (width - 32) / (unit * (w + 20)), (height - 32) / (unit * (h + 20))))
    zoomScaleRef.current = zoom
    setZoomScale(zoom)
    focusCameraOnPoint({ x: x + w / 2, y: y + h / 2 }, target)
  }, [viewSwitch, focus, labelNodes, positions, searchAnchorIds, selectedNodeId, selectedPair, highlightedNodeIds])

  const overviewPaths = useMemo(() => {
    const lines = ['', '']
    const dots = ['', '']
    for (const { key, sourceId, targetId } of viewModel.pairs) {
      if (anyFilterActive && !pairFilterMeta.get(key)?.visible) continue
      const a = positions[sourceId]
      const b = positions[targetId]
      const layer = Number(focused && !direct.has(key) && !branches.has(key))
      if (a && b) lines[layer] += `M${a.x} ${a.y}L${b.x} ${b.y}`
    }
    for (const { compoundId } of viewModel.nodes) {
      const point = positions[compoundId]
      const layer = Number(focused && !selectedNeighborIds.has(compoundId))
      if (point) dots[layer] += `M${point.x} ${point.y}h0.01`
    }
    return { lines, dots }
  }, [viewModel, positions, focused, selectedNeighborIds, direct, branches, anyFilterActive, pairFilterMeta])
  const visibleLabelIds = pickVisibleHomeLabelIds(
    labelNodes, positions, nodeSize, nodeLabelSize * labelFontScale,
    (id) => id === selectedNodeId || id === selectedPair?.sourceId || id === selectedPair?.targetId || id === traceEndId || searchAnchorIds.has(id)
      ? 2
      : Number(highlightedNodeIds.has(id) || pathwayFocus || Boolean(activePathway?.compoundIds.includes(id)) || selectedNeighborIds.has(id) || Boolean(traceNextIds?.has(id))),
  )

  const panelToggle = (
    <button type="button" className="atlas-tool panel-hide-button" onClick={() => setPanelCollapsed(true)}
      title={zh ? '把卡片隐藏到屏幕右侧，随时原样唤回' : 'Hide this card to the right edge; restore it any time'}>
      <PanelRightClose size={15} />
      <span>{zh ? '隐藏' : 'Hide'}</span>
    </button>
  )
  /** 右缘页签的短标签：一眼看出这条页签后面藏的是哪张卡片。 */
  const dockSource = selectedNode
    ? displayName(selectedNode.name, displayOrder).split(' · ')[0]
    : zh ? `${expandedEdgeGroups.length} 种酶` : `${expandedEdgeGroups.length} enzymes`
  const dockLabel = dockSource.length > 12 ? `${dockSource.slice(0, 12)}…` : dockSource
  const drawnUnits = selectedOnly && selectedUnits.size
    ? expandedRenderUnits.filter(unit => selectedUnits.has(unit))
    : expandedRenderUnits
  const openUnit = (edge: ExpandedEdgeGroup) => {
    if (multiSelect) {
      setSelectedEdgeIds(current => selectedUnits.has(edge)
        ? current.filter(id => !edge.edgeIds.includes(id))
        : [edge.representative.edgeId, ...current])
      return
    }
    if (edge.merged) openMergedUnit(edge)
    else setSelectedEdgeIds([edge.representative.edgeId])
  }
  const mapPositions = nodeDragRef.current ? positionsRef.current : positions
  const flowTitle = (mode: Flow, pair: PairEntry) =>
    [compoundTitle(pair.sourceId), mode === 'undirected' ? (zh ? '— 方向未知 —' : '— unknown —') : flowSymbol[mode], compoundTitle(pair.targetId)].join(' ')
  const fanVisible = selectedPair && pairEdges.length > 0 && drawnUnits.length > 1
    && (!anyFilterActive || pairFilterMeta.get(selectedPair.key)?.visible !== false)
  const fanSource = fanVisible ? mapPositions[selectedPair.sourceId] : null
  const fanTarget = fanVisible ? mapPositions[selectedPair.targetId] : null
  const depthLayers = useMemo(() => {
    const layers = new Map<number, { nodes: NodeCard[]; pairs: PairEntry[] }>()
    for (const node of viewModel.nodes) {
      const depth = depthById.get(node.compoundId) ?? 0
      if (!layers.has(depth)) layers.set(depth, { nodes: [], pairs: [] })
      layers.get(depth)?.nodes.push(node)
    }
    for (const pair of viewModel.pairs) {
      layers.get(depthById.get(pair.sourceId) ?? 0)?.pairs.push(pair)
    }
    return Array.from(layers.entries()).sort(([left], [right]) => left - right)
  }, [viewModel, depthById])
  const starStyle = (id: string) => {
    const jitter = stableJitter(id)
    return {
      '--star-depth': (depthById.get(id) ?? 0) * 0.45 + jitter.x * 0.55,
      '--twinkle-duration': `${2.6 + Math.abs(jitter.y) * 0.65}s`,
      '--twinkle-delay': `${(jitter.x - 1) * 2}s`,
    } as CSSProperties
  }
  const homeMapStyle = {
    ['--home-label-scale' as string]: String(labelFontScale),
    ['--home-node-label-size' as string]: `${nodeLabelSize}px`,
    ['--home-feedback-height' as string]: `${scopeFeedbackHeight}px`,
    ['--graph-band-bottom' as string]: `${searchBandHeight}px`,
    ['--graph-band-gap' as string]: `${searchBandHeight + 18}px`,
  } as CSSProperties
  const focusMapDot = (from?: string, direction?: Point) => {
    const origin = from ? positions[from] : {
      x: HOME_VIEWBOX_WIDTH / 2 - cameraRef.current.x / zoomScaleRef.current,
      y: HOME_VIEWBOX_HEIGHT / 2 - cameraRef.current.y / zoomScaleRef.current,
    }
    if (!origin) return
    let bestDistance = Infinity
    let bestId = ''
    for (const node of viewModel.nodes) {
      const id = node.compoundId
      const point = positions[id]
      if (!point || id === from || !nodeElementsRef.current.has(id)) continue
      if (traceChain && !traceNextIds?.has(id)) continue
      const dx = point.x - origin.x
      const dy = point.y - origin.y
      if (direction && dx * direction.x + dy * direction.y <= 0) continue
      const lateral = direction ? Math.abs(dx * direction.y - dy * direction.x) : 0
      const distance = Math.hypot(dx, dy) + 2 * lateral
      if (distance < bestDistance) {
        bestId = id
        bestDistance = distance
      }
    }
    const dot = nodeElementsRef.current.get(bestId)?.querySelector<SVGCircleElement>('.home-map-node-dot')
    if (!dot) return
    dot.focus({ preventScroll: true })
    const rect = dot.getBoundingClientRect()
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    if (top !== dot) focusCameraOnNode(bestId, { x: HOME_VIEWBOX_WIDTH / 2, y: HOME_VIEWBOX_HEIGHT / 2 })
  }
  const adjustZoom = (next: number) => {
    const clamped = Math.min(2.5, Math.max(fullMap ? 0.08 : 0.6, next))
    zoomScaleRef.current = clamped
    scheduleCameraTransform()
    setZoomScale(clamped)
  }
  const handleMapWheel = (event: React.WheelEvent<SVGSVGElement>) => {
    if (!event.ctrlKey && (event.deltaX !== 0 || (event.deltaMode === 0 && Math.abs(event.deltaY) < 40))) {
      const svg = event.currentTarget
      const delta = svgPointerDelta(svg, 0, 0, event.deltaX, event.deltaY)
      cameraRef.current = { x: cameraRef.current.x - delta.x, y: cameraRef.current.y - delta.y }
      scheduleCameraTransform()
      setCamera(cameraRef.current)
      return
    }
    // 滚轮是高频事件:与拖动同一套打法 —— 先写 ref + 直接改 DOM,
    // 停下来 140ms 再 commit 一次 state(缩放百分比标签随之刷新)。
    zoomScaleRef.current = Math.min(2.5, Math.max(fullMap ? 0.08 : 0.6, zoomScaleRef.current * (event.deltaY < 0 ? 1.12 : 0.89)))
    scheduleCameraTransform()
    if (zoomCommitTimerRef.current !== null) window.clearTimeout(zoomCommitTimerRef.current)
    zoomCommitTimerRef.current = window.setTimeout(() => {
      zoomCommitTimerRef.current = null
      setZoomScale(zoomScaleRef.current)
    }, 140)
  }

  const exportLabel = scopeSearch?.query || pathwaySession?.query || (blastScope ? (searchValue.trim() || 'BLAST') : searchValue.trim()) || null
  const pathwayDraftSnapshot = pathwayDraftRef.current
  const pathwayChainSummary = [
    pathwayDraftSnapshot.start.text.trim(),
    ...pathwayDraftSnapshot.vias.map((via) => via.text.trim()),
    pathwayDraftSnapshot.end.text.trim(),
  ].filter(Boolean).join(' → ')
  const enzymeQuerySummary = searchValue.trim() || scopeSearch?.query || (blastScope ? 'BLASTp' : '')
  const searchSummary = searchMode === 'enzyme'
    ? enzymeQuerySummary
    : pathwayChainSummary || pathwaySession?.query || ''
  // Keep one progress message while the route, data and layout settle.
  const pendingMapSearch = mapSearchTransitioning
    || enzymeSearchLoading
    || mapExpanding
    || (mapSearch !== undefined && (
    appliedMapSearchRef.current?.key !== mapSearchKey(mapSearch) ||
    appliedMapSearchRef.current?.nonce !== (mapSearchNonce ?? 0)
  ))

  const mapProgress = loadingFullMap ? (zh ? '正在加载全节点图…' : 'Loading all nodes…')
    : mapExpanding ? (zh ? '正在扩展图谱…' : 'Expanding map…')
    : blastLoading ? (zh ? '正在绘制 BLAST 命中结果…' : 'Drawing BLAST hits on the map…')
    : enzymeSearchLoading ? t('Searching the library…')
    : pathwaySearchLoading ? (zh ? '正在检索通路…' : 'Searching pathways…')
    : pendingMapSearch ? t('Updating map…') : null
  const showMapFeedback = !loading && !error && !mapProgress
  const focusReading = Boolean(pendingSearch || selectedNode || selectedPair || activePathway || selectedLibraryItem)
  const readingMap = scopeActive || focusReading

  // Keep pointer previews independent of graph rendering and structure requests.
  function hideNodeHint() {
    if (nodeHintRef.current) nodeHintRef.current.hidden = true
  }
  useLayoutEffect(hideNodeHint, [graph, hidden, selectedNodeId, selectedPairKey, zoomScale, displayOrder])
  function showNodeHint(dot: EventTarget) {
    const hint = nodeHintRef.current
    if (!hint || nodeDragRef.current || panRef.current || !(dot instanceof SVGCircleElement)
      || !dot.matches('.home-map-node-dot[aria-pressed="false"]')) return
    const stageElement = hint.parentElement!
    const stage = stageElement.getBoundingClientRect()
    const box = dot.getBoundingClientRect()
    hint.textContent = displayName(dot.getAttribute('aria-label')!, displayOrder)
    hint.dataset.id = dot.getAttribute('aria-description')!
    hint.hidden = false
    const left = box.left + (box.width - hint.offsetWidth) / 2 - stage.left
    const above = box.top - stage.top - hint.offsetHeight - 10
    hint.style.left = `${clamp(left, 8, stage.width - hint.offsetWidth - 8)}px`
    const top = above >= mapHeaderBottom(stageElement, stage) ? above : box.bottom - stage.top + 10
    hint.style.top = `${clamp(top, 8, stage.height - hint.offsetHeight - 8)}px`
  }

  return (
    <div className={`home-map-page${hidden ? ' map-hidden' : ''}${pendingMapSearch ? ' map-search-pending' : ''}`} style={homeMapStyle}>
      <section className="atlas-map-stage atlas-live-stage" data-reading={readingMap || undefined} data-focus={focusReading || undefined} aria-label={t("Interactive compound graph homepage")}>
        <header className="graph-top-nav page-toolbar home-search-header">
          <div ref={searchBandRef} className={`home-search-band${composerOpen ? '' : ' is-collapsed'}`}>
            {composerOpen ? (
              <SearchConsole mode={searchMode} onModeChange={switchSearchMode} onOpenTool={onOpenTool}
                views={<ResultViewSwitch view="graph" onRecords={() => {
                  if (blastScope || blastLoading || autoBlastScope) onOpenBlastTable()
                  else onOpenSearch(searchValue.trim())
                }} />}>
                {searchMode === 'enzyme' ? (
                  <div className="home-search-field">
                    <input
                      className="home-search-input"
                      aria-label={t("Search the enzyme library")}
                      value={searchValue}
                      onFocus={() => setSearchFocused(true)}
                      onBlur={(event) => {
                        if (!event.currentTarget.closest('.home-search-field')?.contains(event.relatedTarget)) setSearchFocused(false)
                      }}
                      onChange={(event) => {
                        setSearchValue(event.target.value)
                        setSearchFocused(true)
                      }}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                          event.preventDefault()
                          setSearchFocused(true)
                          const count = visibleSearchSuggestions.length
                          if (count) setActiveSuggestion((activeSuggestion + (event.key === 'ArrowDown' ? 1 : -1) + count) % count)
                        }
                        if (event.key === 'Enter') {
                          const item = visibleSearchSuggestions[activeSuggestion]
                          if (searchFocused && item) void handleSearchSuggestionSelect(item)
                          else void handleSearchSubmit()
                        }
                        if (event.key === 'Escape') setSearchFocused(false)
                      }}
                      placeholder={searchPlaceholder}
                    />
                    <button className="home-search-go" type="button" onClick={() => void handleSearchSubmit()} title={t("Search")} aria-label={t("Search")}>
                      <Search size={17} />
                      <span>{t("Search")}</span>
                    </button>
                    {showSearchSuggestions && (
                      <div className="home-search-suggestions" onPointerDown={(event) => event.preventDefault()}>
                        <div className="home-search-filter-row">
                          {homeSearchFilters.map((filter) => (
                            <button
                              key={filter.id}
                              type="button"
                              className={searchFilter === filter.id ? 'is-active' : ''}
                              onClick={() => setSearchFilter(filter.id)}
                            >
                              {filter.id === 'all' ? (zh ? '全部' : 'All') : kindLabels[filter.id]}
                            </button>
                          ))}
                        </div>
                        <div className="home-search-result-list">
                          {!trimmedSearchValue ? (
                            <div className="atlas-history">
                              <strong>{zh ? '最近搜索' : 'Recent searches'}</strong>
                              <button onClick={() => remember('')}>{zh ? '清空' : 'Clear'}</button>
                              {history.map((query) => <button key={query} onClick={() => { setSearchValue(query); void handleSearchSubmit(query) }}>{query}</button>)}
                            </div>
                          ) : visibleSearchSuggestions.map((item, index) => (
                            <div key={item.id}>
                              {visibleSearchSuggestions[index - 1]?.kind !== item.kind && <div className="atlas-kind">{kindLabels[item.kind]}</div>}
                              <button type="button" className={index === activeSuggestion ? 'is-current' : ''}
                                ref={(element) => { if (element && index === activeSuggestion) element.scrollIntoView({ block: 'nearest' }) }}
                                onClick={() => void handleSearchSuggestionSelect(item)}>
                                <span>
                                  <strong>{item.kind === 'compound' ? displayName(item.title, displayOrder) : item.title}</strong>
                                  <small>{item.subtitle}</small>
                                </span>
                              </button>
                            </div>
                          ))}
                          {trimmedSearchValue && librarySearchLoading && <div className="home-search-empty" role="status">{zh ? '正在检索…' : 'Searching…'}</div>}
                          {spellingHint && !librarySearchLoading && (
                            <button onClick={() => setSearchValue(spellingHint)}>{zh ? '你是否想找 ' : 'Did you mean '}{spellingHint}?</button>
                          )}
                          {suggestionError && <button onClick={() => setRetrySuggestions((n) => n + 1)}>{zh ? '部分联想加载失败，点击重试' : 'Suggestions unavailable. Retry'}</button>}
                          {trimmedSearchValue && !librarySearchLoading && !suggestionError && !visibleSearchSuggestions.length && (
                            <div className="home-search-empty">{zh ? '此类别暂无匹配，请尝试其他类别、英文名或数据库编号。' : 'Try a different category, alias or database ID.'}</div>
                          )}
                          {trimmedSearchValue && <button type="button" onClick={() => void handleSearchSubmit()}>{zh ? '搜索全部结果' : 'Search all results'}</button>}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <PathwaySearchComposer
                    busy={pathwaySearchLoading}
                    externalError={pathwayError}
                    initialDraft={pathwayDraftRef.current}
                    onDraftChange={(draft) => {
                      pathwayDraftRef.current = draft
                    }}
                    onRun={(payload) => {
                      // 先写入 URL, 再由 `mapSearch` 回流触发 `runPathwaySearch`。
                      if (onMapSearch) {
                        onMapSearch({
                          mode: 'pathway',
                          query: '',
                          start: payload.startCompoundId,
                          end: payload.endCompoundId,
                          via: payload.viaCompoundIds,
                        })
                        return
                      }
                      void runPathwaySearch(payload)
                    }}
                    onDismissError={() => setPathwayError(null)}
                  />
                )}
              </SearchConsole>
            ) : (
              <button
                type="button"
                className="home-search-summary"
                onClick={() => setComposerOpen(true)}
                title={t('Expand search')}
                aria-label={t('Expand search')}
                aria-expanded="false"
              >
                {searchMode === 'enzyme' ? <Search size={16} /> : <Route size={16} />}
                <span className="home-search-summary-mode">{t(searchMode === 'enzyme' ? 'Enzyme search' : 'Pathway search')}</span>
                {searchSummary && <span className="home-search-summary-query">{searchSummary}</span>}
                <ChevronDown size={16} className="home-search-summary-chevron" />
              </button>
            )}
          </div>
        </header>

        <aside
          className={`graph-filter-sidebar ${filtersOpen ? '' : 'is-collapsed'}`}
          aria-label={t("Graph filters and controls")}
          aria-hidden={!filtersOpen}
        >
          <div className="home-filter-head">
            <SlidersHorizontal size={19} className="home-filter-head-icon" aria-hidden="true" />
            <p className="graph-filter-title">{t("Filters")}</p>
            {anyFilterActive && (
              <button className="home-filter-reset" type="button" onClick={resetActiveFilters}>
                {t("Reset")}
              </button>
            )}
          </div>

          {searchSet.length > 0 && (
            <div className="home-search-scope">{t('Search scope')} · {searchSet.map(sourceLabel).join(', ')}</div>
          )}
          <div className="home-filter-group">
            <p className="home-filter-label"><Globe size={15} aria-hidden="true" />{t("Organism")}</p>
            <button className={`home-filter-select ${speciesMenuOpen ? 'is-open' : ''}`} type="button" onClick={() => setSpeciesMenuOpen((open) => !open)} aria-expanded={speciesMenuOpen}>
              <span className="home-filter-select-value">{activeFilters.species.length === 0 ? t('All organisms') : zh ? `已选 ${activeFilters.species.length} 个` : `${activeFilters.species.length} selected`}</span>
              <ChevronDown size={15} />
            </button>
            {speciesMenuOpen && (
              <div className="home-filter-menu">
                <div className="home-filter-search">
                  <Search size={13} />
                  <input value={speciesQuery} onChange={(event) => setSpeciesQuery(event.target.value)} placeholder={t("Search organisms…")} autoFocus />
                </div>
                <div className="home-filter-list">
                  {speciesSelectOptions.filter((species) => organismMatches(species, speciesQuery)).map((species) => {
                    const checked = activeFilters.species.includes(species)
                    return (
                      <button key={species} type="button" className={checked ? 'is-checked' : ''} onClick={() => toggleSpeciesFilter(species)} aria-pressed={checked} title={displayName(species, displayOrder, true)}>
                        <span className={`home-filter-check ${checked ? 'checked' : ''}`}>{checked && <Check size={11} />}</span>
                        <span className="home-filter-option-label">{displayName(species, displayOrder, true)}</span>
                      </button>
                    )
                  })}
                  {speciesSelectOptions.length === 0 && <div className="home-filter-empty">{t("No organism data yet.")}</div>}
                  {speciesSelectOptions.length > 0 && !speciesSelectOptions.some((species) => organismMatches(species, speciesQuery)) && <div className="home-filter-empty">{t('No matching organisms.')}</div>}
                </div>
              </div>
            )}
            {activeFilters.species.length > 0 && (
              <div className="home-chip-row home-species-chips">
                {activeFilters.species.map((species) => (
                  <button key={species} type="button" className="home-chip on" onClick={() => toggleSpeciesFilter(species)} title={t('Remove {name}', { name: species })}>
                    {displayName(species, displayOrder, true)} <X size={11} />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="home-filter-group">
            <p className="home-filter-label">{t('Organism classification')}</p>
            <div className="home-chip-row home-domain-segments">
              {ORGANISM_DOMAIN_OPTIONS.map(([domain, label]) => (
                <button
                  key={domain}
                  type="button"
                  className={`home-chip ${activeFilters.organismDomain === domain ? 'on' : ''}`}
                  aria-pressed={activeFilters.organismDomain === domain}
                  onClick={() => setActiveFilters((previous) => ({
                    ...previous,
                    organismDomain: previous.organismDomain === domain ? null : domain,
                  }))}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          </div>

          {/* 没有可筛的来源时整组不渲染 —— 空的 chip 行只是个视觉噪声。
              搜索集生效但图上一个来源都没有时会走到这里。 */}
          {sourceFilterOptions.length > 0 && (
          <div className="home-filter-group">
            <p
              className="home-filter-label"
              title={zh ? 'Swiss-Prot 为人工审核记录，TrEMBL 为尚未人工审核的记录。' : 'Swiss-Prot holds reviewed UniProt entries; TrEMBL holds unreviewed ones.'}
            >{t("Result source")}</p>
            <div className="home-chip-row home-source-chips" aria-busy={loading && !graph}>
              {loading && !graph ? <span className="home-source-loading" aria-hidden="true" /> : sourceFilterOptions.map((key) => {
                const checked = activeFilters.sourceTypes.includes(key)
                return (
                  <button key={key} type="button" aria-pressed={checked} className={`home-chip ${checked ? 'on' : ''}`} onClick={() => toggleSourceFilter(key)} title={t(checked ? 'Remove {name}' : 'Filter by {name}', { name: t(sourceLabel(key)) })}>
                    {checked && <Check size={13} aria-hidden="true" />}
                    <Database size={13} aria-hidden="true" />
                    {t(sourceLabel(key))}
                  </button>
                )
              })}
            </div>
          </div>
          )}

          {/* The score filter also covers unannotated entries. Keep both states explicit. */}
          <div className="home-filter-group">
            <div className="home-filter-label-row">
              <p className="home-filter-label">{t("DeepSolNet prediction score")}</p>
              <TermHelp term="DeepSolNet" />
            </div>
            <div className="home-chip-row home-membrane-chips">
              <button
                type="button"
                className={`home-chip ${activeFilters.showMembrane ? 'on' : ''}`}
                onClick={() => toggleMembraneLayer('membrane')}
                aria-pressed={activeFilters.showMembrane}
              >
                <span className={`home-check-box ${activeFilters.showMembrane ? 'checked' : ''}`}>{activeFilters.showMembrane && <Check size={12} aria-hidden="true" />}</span>
                {t("Membrane")}
              </button>
              <button
                type="button"
                className={`home-chip ${activeFilters.showNonMembrane ? 'on' : ''}`}
                onClick={() => toggleMembraneLayer('nonMembrane')}
                aria-pressed={activeFilters.showNonMembrane}
              >
                <span className={`home-check-box ${activeFilters.showNonMembrane ? 'checked' : ''}`}>{activeFilters.showNonMembrane && <Check size={12} aria-hidden="true" />}</span>
                {t("Non-membrane or unannotated")}
              </button>
            </div>

            <div className={`home-filter-subgroup ${activeFilters.showNonMembrane ? '' : 'is-disabled'}`}>
              <div className="home-filter-label-row home-score-row">
                <p
                  className="home-filter-label"
                  title={t('DeepSolNet model reference score — not a solubility label')}
                >
                  {t("Minimum score")}
                </p>
                <span className="control-value">{activeFilters.minScore.toFixed(2)}</span>
              </div>
              <input
                id="home-min-score"
                className="control-slider"
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={activeFilters.minScore}
                disabled={!activeFilters.showNonMembrane}
                onChange={(event) => setMinScore(Number(event.target.value))}
                aria-label={t("Minimum prediction score for non-membrane or unannotated entries")}
              />
            </div>
          </div>

          <div className={`floating-pill mapping-pill ${controlsOpen ? 'is-open' : ''}`}>
            <button
              ref={controlsButtonRef}
              type="button"
              popoverTarget={inlineControls ? undefined : 'graph-controls'}
              onClick={inlineControls ? () => setControlsOpen(open => !open) : undefined}
              aria-expanded={controlsOpen}
              aria-controls="graph-controls"
            >
              <span className="home-filter-section-icon"><Share2 size={16} aria-hidden="true" /></span>
              <span>{t("Graph controls")}</span>
              {inlineControls ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>
            {filtersOpen && !hidden && (
              <div
                id="graph-controls"
                className="control-home-menu"
                popover={inlineControls ? undefined : 'auto'}
                hidden={inlineControls && !controlsOpen}
                onToggle={event => setControlsOpen(event.newState === 'open')}
              >
                <div className="control-group">
                  <label htmlFor="home-node-size">{t("Node size")}</label>
                  <div className="control-slider-row">
                    <input id="home-node-size" className="control-slider" type="range" min="0.7" max="2.8" step="0.05" value={nodeSize} onChange={(event) => setNodeSize(Number(event.target.value))} />
                    <span className="control-value">{nodeSize.toFixed(1)}</span>
                  </div>
                </div>
                <div className="control-group">
                  <label htmlFor="home-edge-thickness">{t("Edge thickness")}</label>
                  <div className="control-slider-row">
                    <input id="home-edge-thickness" className="control-slider" type="range" min="0.5" max="2.4" step="0.05" value={edgeThickness} onChange={(event) => setEdgeThickness(Number(event.target.value))} />
                    <span className="control-value">{edgeThickness.toFixed(2)}</span>
                  </div>
                </div>
                <div className="control-group">
                  <label htmlFor="home-label-font">{t("Label font size")}</label>
                  <div className="control-slider-row">
                    <input id="home-label-font" className="control-slider" type="range" min="0.6" max="2.6" step="0.05" value={labelFontScale} onChange={(event) => setLabelFontScale(Number(event.target.value))} />
                    <span className="control-value">{labelFontScale.toFixed(2)}×</span>
                  </div>
                </div>
                <div className="control-menu-actions">
                  <button
                    type="button"
                    popoverTarget={inlineControls ? undefined : 'graph-controls'}
                    popoverTargetAction="hide"
                    onClick={() => { resetLayout(); setControlsOpen(false) }}
                  >{t("Reset layout")}</button>
                </div>
              </div>
            )}
          </div>

          <div className="flow-legend">
            <strong>{zh ? '点击连线或酶标签查看方向' : 'Click a line or enzyme label to see direction'}</strong>
            <div><b>→</b>{zh ? '沿箭头生成产物' : 'Points to product'}</div>
            <div><b>↔</b>{zh ? '两个方向均有记录' : 'Both directions recorded'}</div>
            <div><b>○</b>{zh ? '方向未知，仅作候选' : 'Unknown · candidate only'}</div>
          </div>
          <div className="graph-zoom-controls" aria-label={t("Map zoom controls")}>
            <button type="button" onClick={() => adjustZoom(zoomScaleRef.current - 0.1)} aria-label={t("Zoom out")}>−</button>
            <span>{Math.round(zoomScale * 100)}%</span>
            <button type="button" onClick={() => adjustZoom(zoomScaleRef.current + 0.1)} aria-label={t("Zoom in")}>+</button>
            <button type="button" onClick={() => adjustZoom(1)} aria-label={t("Reset zoom")}>{t("Reset")}</button>
          </div>
        </aside>

        {/* 两个按钮都常驻,只切 `is-hidden` 而不条件渲染 —— 卸载是一帧消失的,没得过渡。
            `is-hidden` 里带 visibility:hidden(延迟到动画结束),所以隐藏的那个不会留在
            tab 顺序里。 */}
        <button
          className={`home-sidebar-collapse ${filtersOpen ? '' : 'is-hidden'}`}
          type="button"
          onClick={() => { setFiltersOpen(false); setControlsOpen(false) }}
          aria-label={t("Collapse filters")}
          title={t("Collapse filters")}
        >
          <ChevronLeft size={14} />
        </button>

        <button
          className={`home-sidebar-reopen ${filtersOpen ? 'is-hidden' : ''}`}
          type="button"
          onClick={() => { setFiltersOpen(true); setGuideOpen(false) }}
          aria-label={t("Show filters")}
          title={t("Show filters")}
        >
          <ChevronRight size={14} /><span className="home-sidebar-label">{t('Filters')}</span>
          {anyFilterActive && <span className="home-sidebar-reopen-dot" aria-hidden="true" />}
        </button>

        <div className="atlas-tools">
          {(selectedNode || selectedPair || searchAnchor) && !pickerOpen && !traceChain && !enzymeSearchLoading && (
            <div className="atlas-focus" role="group" aria-label={zh ? '显示范围' : 'Graph visibility'}>
              {([
                ['all', pathwaySession ? (zh ? '查看完整通路图' : 'View pathway graph') : zh ? '在全节点图上查看' : 'View all nodes'],
                ['dim', zh ? '突出关联' : 'Highlight related'],
                ['only', zh ? '仅看关联' : 'Related only'],
              ] as const).map(([mode, label]) => (
                <button key={mode} type="button" aria-pressed={focus === mode} disabled={loadingFullMap && mode === 'all'} aria-label={label} onClick={() => void changeFocus(mode)}>
                  <span className="wide-map-label">{label}</span>
                  <span className="narrow-map-label">{mode === 'all'
                    ? (pathwaySession ? (zh ? '通路图' : 'Route') : (zh ? '全图' : 'All'))
                    : mode === 'dim' ? (zh ? '突出关联' : 'Focus') : (zh ? '仅关联' : 'Related')}</span>
                </button>
              ))}
            </div>
          )}
          <button className="atlas-tool" aria-expanded={guideOpen} aria-label={zh ? '图例与操作' : 'Graph guide'}
            onClick={() => setGuideOpen(!guideOpen)}>
            <span className="wide-map-label">{zh ? '图例与操作' : 'Graph guide'}</span>
            <span className="narrow-map-label">{zh ? '图例' : 'Guide'}</span>
          </button>
          <button
            className="atlas-tool atlas-tool-export"
            type="button"
            onClick={() => { setGuideOpen(false); setExportOpen(true) }}
            aria-label={t("Export graph")}
            title={t("Export graph")}
          >
            <Download size={14} />
            <span>{t("Export graph")}</span>
          </button>
          {onOpenAssistant && <AssistantTrigger onOpen={() => { setGuideOpen(false); onOpenAssistant() }} />}
          <GraphExportDialog
            open={exportOpen}
            onClose={closeExport}
            svgRef={svgRef}
            label={exportLabel}
          />
          {guideOpen && <aside className="atlas-guide">
            <button className="atlas-tool" style={{ float: 'right' }} onClick={() => setGuideOpen(false)}>{zh ? '关闭' : 'Close'}</button>
            <strong>{zh ? '图例与操作' : 'Graph guide'}</strong>
            <h4>{zh ? '节点与连线' : 'Nodes and edges'}</h4>
            <ul className="guide-symbols">
              <li><i className="guide-dot" />{zh ? '化合物' : 'Compound'}</li>
              <li><i className="guide-line" />{zh ? '直接反应' : 'Direct reaction'}</li>
              <li><i className="guide-line dashed" />{zh ? '同一前体的其他产物（最多 3 个）' : 'Other products of a shared precursor (up to 3)'}</li>
              <li><b>{zh ? '酶 × 22' : 'Enz × 22'}</b>{zh ? '共 22 种不同的酶' : '22 distinct enzymes'}</li>
            </ul>
            <h4>{zh ? '反应方向' : 'Reaction direction'}</h4>
            <div className="guide-hint">{zh ? '点连线或酶标签展开方向。折叠时仅表示有反应记录。' : 'Click a line or enzyme label to reveal direction. Collapsed lines only indicate a record.'}</div>
            <ul className="guide-symbols">
              <li><b>→</b>{zh ? '箭头指向产物' : 'Points to the product'}</li>
              <li><b>↔</b>{zh ? '双向均有记录，催化酶可能不同' : 'Both directions recorded, possibly with different enzymes'}</li>
              <li><b>○</b>{zh ? '方向未知，检索时两个方向都列为候选' : 'Unknown direction. Both ways are candidates in searches.'}</li>
            </ul>
            <details>
              <summary>{zh ? '如何聚焦关联反应' : 'Focus on related reactions'}</summary>
              <ul className="guide-symbols">
                <li><b>{zh ? '突出关联' : 'Highlight'}</b>{zh ? '选中化合物后淡化背景' : 'Fade unrelated items after selecting a compound'}</li>
                <li><b>{zh ? '仅看关联' : 'Related only'}</b>{zh ? '隐藏无关节点和连线' : 'Hide unrelated nodes and lines'}</li>
                <li><b>{zh ? '选中连线' : 'Select line'}</b>{zh ? '聚焦该反应和两端化合物' : 'Focus on the reaction and its endpoints'}</li>
              </ul>
            </details>
            <h4>{zh ? '图谱操作' : 'Map controls'}</h4>
            <ul className="guide-symbols">
              <li><b>{zh ? '拖动圆点' : 'Drag node'}</b>{zh ? '调整节点位置' : 'Reposition a compound'}</li>
              <li><b>{zh ? '拖动空白' : 'Drag canvas'}</b>{zh ? '移动图谱' : 'Pan the map'}</li>
              <li><b>{zh ? '滚轮' : 'Wheel'}</b>{zh ? '放大或缩小' : 'Zoom in or out'}</li>
              <li><b>Esc</b>{zh ? '收起反应列表' : 'Close reaction list'}</li>
              <li><b>↑ ↓ ← →</b>{zh ? '聚焦图谱后平移，按 + / − 缩放' : 'Focus map to pan. Use + / − to zoom.'}</li>
            </ul>
            <label>{zh ? '名称显示' : 'Names'} <select value={displayOrder} onChange={event => setOrder(event.target.value as DisplayOrder)}>
              <option value="zh">中文 · English</option>
              <option value="en">English · 中文</option>
              <option value="original">{zh ? '仅英文原名' : 'Original only'}</option>
            </select></label>
            <h4>{zh ? '术语速查' : 'Glossary'}</h4>
            {atlasTerms.map(([term, cn, en]) => <details key={term}><summary>{term}</summary>{zh ? cn : en}</details>)}
          </aside>}
        </div>
        {loading && <GraphLoader />}
        {error && !loading && (
          <div className="home-map-feedback error-state" role="alert">
            <X size={18} />
            <span>{t('Unable to load the graph. Please try again.')}<details><summary>{t('Technical details')}</summary>{t(error)}</details></span>
            <button className="home-map-retry" type="button" onClick={() => setGraphRetryNonce((value) => value + 1)}>{t('Retry')}</button>
          </div>
        )}
        {!loading && !error && mapProgress && (
          <div className="home-map-feedback map-search-transition" role="status">
            <NodeLinkSpin size="sm" /> {mapProgress}
          </div>
        )}
        {showMapFeedback && searchFeedback && (
          <div className={`home-search-feedback ${searchFeedback.error ? 'is-error' : ''}`} role={searchFeedback.error ? 'alert' : 'status'}>{searchFeedback.text}</div>
        )}
        {searchMode === 'enzyme' && scopeSearch && !pendingSearch && (
          <div ref={scopeFeedbackRef} className="home-scope-feedback" role="status">
            <strong className={`scope-query${searchValue.trim() === scopeSearch.query && composerOpen ? ' repeats-input' : ''}`} title={scopeSearch.query}>“{scopeSearch.query}”</strong>
            {fullMap && focus === 'all' ? (
              <span className="scope-count">{zh ? '全图' : 'Full graph'} · {viewModel.nodes.length} {zh ? '个化合物' : 'compounds'}</span>
            ) : scopeSearch.kind === 'compound' ? (
              <span className="scope-count">
                {scopeSearch.shown > 0 && scopeSearch.total > 0
                  ? <><span className="wide-map-label">{t('Compound scope')} · </span>{t('Family compounds')} {scopeSearch.shown}/{scopeSearch.total}</>
                  : t('Compound scope')}
                {scopeSearch.reactionCount ? ` · ${t('Reactions')}: ${scopeSearch.reactionCount}` : ''}
              </span>
            ) : (
              <span className="scope-count">
                {zh
                  ? `候选酶 ${scopeSearch.total} 个${scopeSearch.total === 200 ? '（已达上限）' : ''} · 展示 ${scopeSearch.shown} 个代表酶`
                  : `${scopeSearch.total} candidate${scopeSearch.total === 1 ? '' : 's'}${scopeSearch.total === 200 ? ' (limit reached)' : ''} · ${scopeSearch.shown} representative${scopeSearch.shown === 1 ? '' : 's'} shown`}
              </span>
            )}
            <div className="scope-actions">
              {scopeSearch.kind === 'enzyme' && (
                <button className="home-scope-action primary" type="button" onClick={() => onOpenSearch(scopeSearch.query)}>{t("View all results")}</button>
              )}
              <button className="home-scope-action ghost" type="button" onClick={clearSearchEverywhere}>{t("Clear search")}</button>
            </div>
          </div>
        )}
        {searchMode === 'enzyme' && blastScope && !pendingSearch && (
          <div ref={scopeFeedbackRef} className="home-scope-feedback blast-scope-feedback" role="status">
            <strong className="scope-query">BLASTp</strong>
            <span className="scope-count">
              {blastScope.hits} hit{blastScope.hits === 1 ? '' : 's'} · query {blastScope.queryLength} aa · threshold E-value ≤ {blastScope.threshold === 10 ? '10' : blastScope.threshold.toExponential(0)} · {blastScope.searchedSubjects} subjects
            </span>
            <div className="scope-actions">
              <button className="home-scope-action primary" type="button" onClick={onOpenBlastTable}>{t("View all results")}</button>
              <button className="home-scope-action ghost" type="button" onClick={clearSearchEverywhere}>{t("Clear search")}</button>
            </div>
          </div>
        )}
        {noResult && showMapFeedback && (
          <div className="home-noresult-panel" role="status">
            <h3>{zh ? (searchMode === 'pathway' ? '未找到通路' : '图谱暂无匹配结果') : searchMode === 'pathway' ? 'No pathway found' : 'Nothing matched on the map'}</h3>
            <p>{noResultMessage ? t(noResultMessage.key, noResultMessage.params) : t(searchMode === 'pathway' ? 'Try different start/end compounds or fewer intermediate steps.' : 'Try a different compound name, enzyme name, EC number, or organism.')}</p>
            <div className="home-noresult-actions">
              {searchMode === 'pathway' ? (
                <button className="home-scope-action" type="button" onClick={() => {
                  const reverse = noResultMessage?.reverse
                  if (!reverse) return
                  const draft = pathwayDraftRef.current
                  pathwayDraftRef.current = { start: draft.end, end: draft.start, vias: [...draft.vias].reverse() }
                  setComposerOpen(false)
                  if (onMapSearch) onMapSearch({ mode: 'pathway', query: '', start: reverse.startCompoundId, end: reverse.endCompoundId, via: reverse.viaCompoundIds })
                  else void runPathwaySearch(reverse)
                }}>{zh ? '反向检索' : 'Search in reverse'}</button>
              ) : (
                <button className="home-scope-action" type="button" onClick={noResultMessage?.blast ? onOpenBlastTable : () => onOpenSearch(mapSearch?.query || searchValue.trim() || undefined)}>
                  {t("View all results")}
                </button>
              )}
              <button className="home-scope-action ghost" type="button" onClick={clearSearchEverywhere}>{t("Clear search")}</button>
            </div>
          </div>
        )}

        {/* The 连星 pill sits directly beneath the collapsed search summary so it
            never overlaps the pathway card list on the right. */}
        {searchMode === 'pathway' && !loading && !error && graph && !detailOpen && pathwaySession && !composerOpen && !traceChain && (
          <button
            className="trace-start-button"
            type="button"
            onClick={beginTrace}
            disabled={Boolean(traceChain)}
            title={t('Trace a route on the map: click compounds connected to the start, one step at a time, until you reach the end compound')}
          >
            <Link2 size={13} />
            <span>{t("Trace")}</span>
          </button>
        )}

        {traceChain && searchMode === 'pathway' && !loading && !error && graph && !detailOpen && (
          <div className="pw-trace-bar" ref={traceBarRef} aria-live="polite">
            <span className="pw-trace-strong">
              <Link2 size={13} />
              <strong>{t('{count} nodes', { count: traceChain.length })}</strong>
            </span>
            <span className="pw-trace-current" title={t("Current compound")}>{compoundName(traceCurrentId || '')}</span>
            <span className="pw-trace-guide">{zh ? '终点' : 'Goal'} · {compoundName(traceEndId || '')}</span>
            <button type="button" className="pw-trace-undo" onClick={undoTrace} disabled={!traceChain || traceChain.length <= 1} title={t("Undo the last pick")}>
              <ArrowLeft size={13} />
              <span>{t("Undo")}</span>
            </button>
            <button type="button" className="pw-trace-cancel" onClick={cancelTrace} title={t("Cancel tracing and restore the previous selection")}>
              <X size={13} />
              <span>{t("Cancel")}</span>
            </button>
            <div className="pw-trace-options" key={traceCurrentId}>
              {traceNextIds?.size ? <>
                <strong>{zh ? '下一步' : 'Next'}</strong>
                {[...traceNextIds].map(id => (
                  <button type="button" key={id} onClick={() => handleTraceTap(id)}>
                    {compoundName(id)}{id === traceEndId && (zh ? ' · 完成' : ' · Finish')}
                  </button>
                ))}
              </> : <span>{zh ? '暂无可选节点，请撤销上一步或调整筛选。' : 'No next step. Undo or adjust filters.'}</span>}
            </div>
            {traceHint && <span className="pw-trace-hint is-error">{t(traceHint)}</span>}
          </div>
        )}

        {!loading && !error && graph && (
          <svg
            ref={svgRef}
            className="home-map-svg home-live-map"
            onPointerOver={event => {
              if (event.pointerType !== 'touch' && !event.buttons) showNodeHint(event.target)
            }}
            onPointerOut={hideNodeHint}
            onFocus={event => { if (event.target.matches(':focus-visible')) showNodeHint(event.target) }}
            onBlur={hideNodeHint}
            onPointerDownCapture={hideNodeHint}
            onWheelCapture={hideNodeHint}
            onKeyDownCapture={hideNodeHint}
            viewBox={`0 0 ${HOME_VIEWBOX_WIDTH} ${HOME_VIEWBOX_HEIGHT}`}
            tabIndex={0}
            role="group"
            onKeyDown={(event) => {
              if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return
              if (['+', '=', '-'].includes(event.key)) {
                event.preventDefault()
                adjustZoom(zoomScaleRef.current + (event.key === '-' ? -0.1 : 0.1))
                return
              }
              if (event.target !== event.currentTarget) return
              const directions: Record<string, Point> = {
                ArrowLeft: { x: 6, y: 0 }, ArrowRight: { x: -6, y: 0 },
                ArrowUp: { x: 0, y: 6 }, ArrowDown: { x: 0, y: -6 },
              }
              const delta = directions[event.key]
              if (delta) {
                event.preventDefault()
                cameraRef.current = { x: cameraRef.current.x + delta.x, y: cameraRef.current.y + delta.y }
                setCamera(cameraRef.current)
              } else if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                focusMapDot()
              }
            }}
            aria-description={zh ? '方向键平移，加减键缩放。按回车进入选点，再用方向键切换光点。' : 'Pan with arrows and zoom with plus or minus. Press Enter to focus a dot, then use arrows to move between dots.'}
            aria-label={t("Draggable compound graph")}
            onPointerDown={handleMapPointerDown}
            onPointerMove={handleMapPointerMove}
            onPointerUp={finishMapPan}
            onPointerCancel={finishMapPan}
            onLostPointerCapture={finishMapPan}
            onWheel={handleMapWheel}
          >
            <defs>
              <radialGradient id="home-star-light">
                <stop offset="0%" stopColor="#fffef1" />
                <stop offset="22%" stopColor="#fff3be" />
                <stop offset="48%" stopColor="#ffca58" />
                <stop offset="78%" stopColor="#df9221" />
                <stop offset="100%" stopColor="#a66514" />
              </radialGradient>
              <radialGradient id="home-star-selected">
                <stop offset="0%" stopColor="#fffef3" />
                <stop offset="38%" stopColor="#fff1ab" />
                <stop offset="80%" stopColor="#ffbd38" />
                <stop offset="100%" stopColor="#ed9518" />
              </radialGradient>
              <radialGradient id="home-star">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="28%" stopColor="#fffbe5" />
                <stop offset="52%" stopColor="#ffe09a" />
                <stop offset="68%" stopColor="#ffbb52" stopOpacity="0.86" />
                <stop offset="100%" stopColor="#ffad42" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect className="home-map-pan-layer" x="0" y="0" width={HOME_VIEWBOX_WIDTH} height={HOME_VIEWBOX_HEIGHT} />

            {/* transform 故意从 ref 取值而不从 camera/zoomScale state：拖动中 state 尚未
                commit,若此时有别的原因触发重渲染,用 state 会把画面弹回手势起点。
                ref 在任何渲染时刻都是最新值,与手势期间直接写进 DOM 的值一致。 */}
            <g ref={cameraLayerRef} className={`home-map-camera${fullMap && viewModel.nodes.length > 300 ? ' large-map' : ''}${focused ? ' has-depth-focus' : ''}${traceChain ? ' is-tracing' : ''}`} transform={cameraTransform(cameraRef.current, zoomScaleRef.current)}>
              {(focused && focus === 'only' ? [true] : focused || selectedPair ? [false, true] : [false]).map((foreground) => (
              <g key={String(foreground)} className={foreground ? 'map-foreground' : 'map-base'}>
              <g className="home-map-edges live-map-edges">
                {depthLayers.map(([depth, layer]) => (
                <g key={depth} data-depth={depth} style={{ '--map-depth': depth } as CSSProperties}>
                {layer.pairs.map((pair) => {
                  const branch = branches.has(pair.key)
                  const related = direct.has(pair.key) || branch
                  if ((focused ? related : pair === selectedPair) !== foreground) return null
                  const source = mapPositions[pair.sourceId]
                  const target = mapPositions[pair.targetId]
                  if (!source || !target) return null
                  const distant = focused && !related
                  const pairMeta = anyFilterActive ? pairFilterMeta.get(pair.key) : undefined
                  if (pairMeta && !pairMeta.visible) return null
                  // 折叠对可能挂着两个 group，高亮要认全部（单元素时与原逻辑等价）。
                  const pairGroupIds = pair.edgeGroupIds.length > 0 ? pair.edgeGroupIds : [pair.key]
                  const isExpanded = selectedPairKey === pair.key && pairEdges.length > 0
                  const expandedItems = drawnUnits
                  const displayCount = pairMeta ? pairMeta.passing : pair.count
                  // 这行字写的是 `enzyme*N`，N 必须是**不同的酶**数而不是记录数：同一个酶用两条
                  // 反应催化同一对化合物时后端给两条记录，`count=2` 而酶只有 1 个。过滤生效时
                  // 同理，按通过的单元去重。`displayCount` 仍按记录数管线型（`multi`）与粗细。
                  const labelCount = pairMeta ? pairMeta.enzymes : pair.enzymeCount
                  // When a composite is filtered down to a single surviving enzyme, that enzyme's
                  // accession is the one to annotate the collapsed line with.
                  const filteredSingle = labelCount === 1 && anyFilterActive && pair.edgeGroupIds.length > 0
                    ? homePairPassingUnits(pair, groupItemMap, activeFilters)[0]
                    : undefined
                  const singleUnit = filteredSingle || pair.edges[0]
                  const singleUnitAccession = singleUnit ? homeUnitAccession(singleUnit) : null
                  // 只剩一个酶时没有 `enzyme*1` 这种写法。复合边折叠着的时候 `pair.edges` 可能是
                  // 空的，末尾兜到 `pair.label` —— 此时酶只有一个，它就是那个酶的 uniprot/名字。
                  const singleUnitName = anyFilterActive
                    ? (singleUnit ? homeUnitLabel(singleUnit) : null)
                    : (pair.edges[0]?.card?.primaryName || pair.label)
                  const pairLineLabel = labelCount > 1 ? (zh ? `酶 × ${labelCount}` : `enzyme × ${labelCount}`) : (singleUnitAccession || singleUnitName || (zh ? '酶' : 'enzyme'))
                  const highlightedPair = !selectedPairKey && (pairGroupIds.some((groupId) => highlightedEdgeGroupIds.has(groupId)) || pair.edgeIds.some((edgeId) => highlightedEdgeIds.has(edgeId)))
                  const pathwayPair = Boolean(activePathway && activePathwayStepKeys?.has(pair.key))
                  const pairActive = selectedPairKey === pair.key
                  const tracePath = Boolean(traceChain && pathwayPair)
                  const traceMuted = Boolean(traceChain && !pathwayPair)
                  const mutePair = focusedPair ? pair.key !== focusedPair : focusedChain && !pathwayPair
                  const showPairLabel = !distant && (pairActive || highlightedPair || pathwayPair || (!traceChain && zoomScale >= 1.8))
                  const collapsedStroke = (pairActive ? 2.2 : branch ? 1.35 : related ? 1.9 : highlightedPair ? 2.6 : pathwayPair ? 1.7 : 0.85) * edgeThickness
                  // In a scoped result, expanding a composite can surface background
                  // isoenzymes alongside the enzymes that were actually searched. Tag
                  // each expanded line as retrieved (the searched enzymes) or not so
                  // the searched edges can be drawn clearly stronger.
                  const scopedRender = Boolean(scopeHitSet)
                  // 合并单元要用**全体成员**判命中：只查 `group.enzymeId`（= members[0]）
                  // 会让「圈定的检索命中了组里第 2 个酶」的那条线被当成背景色。
                  const retrievedFlags = scopedRender
                    ? expandedItems.map((group) =>
                        group.merged ? Boolean(group.members?.some((member) => scopeHitSet!.has(member.enzymeId))) : scopeHitSet!.has(group.enzymeId),
                      )
                    : null
                  const retrievedColorOf = retrievedFlags ? new Array<number>(expandedItems.length).fill(0) : null
                  if (retrievedFlags && retrievedColorOf) {
                    let run = 0
                    retrievedFlags.forEach((isRetrieved, index) => {
                      if (isRetrieved) {
                        retrievedColorOf[index] = run % 4
                        run += 1
                      }
                    })
                  }
                  return (
                    <g key={pair.key} className={`home-map-edge-group${mutePair ? ' assistant-muted' : ''}${distant ? ' is-distant' : ''}${tracePath ? ' trace-path' : ''}${traceMuted ? ' trace-muted' : ''}`} ref={(element) => { if (element) edgeElementsRef.current.set(pair.key, element); else edgeElementsRef.current.delete(pair.key) }}>
                      {!isExpanded && <title>{zh ? '点击展开查看反应方向' : 'Click to see reaction directions'}</title>}
                      {!isExpanded && (
                        <>
                          <path
                            data-offset={0} d={edgePath(source, target, 0)}
                            className={`home-map-path ${branch ? 'shared-precursor' : related ? 'direct-reaction' : ''} ${displayCount > 1 ? 'multi' : ''} ${pairActive ? 'active' : ''} ${highlightedPair ? 'highlighted' : ''} ${pathwayPair ? 'pathway' : ''}`}
                            style={{ strokeWidth: collapsedStroke }}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => { event.stopPropagation(); void handlePairClick(pair) }}
                          />
                          <path data-offset={0} d={edgePath(source, target, 0)} className="home-map-hit" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); void handlePairClick(pair) }} />
                          {!distant && <text data-offset={0} data-label-gap={1.8} x={(source.x + target.x) / 2} y={(source.y + target.y) / 2 - 1.8}
                            className={`home-edge-label ${showPairLabel ? 'is-visible' : ''}`}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => { event.stopPropagation(); void handlePairClick(pair) }}>
                            {pairLineLabel}
                          </text>}
                        </>
                      )}
                      {isExpanded && expandedItems.map((edge, index) => {
                        const offset = enzymeOffset(index, expandedItems.length)
                        const pathwayEdge = Boolean(activePathway && activePathwayStepKeys?.has(pair.key))
                        // 合并单元的 edgeIds 是全体成员的**并集**，所以展开后选中其中
                        // 任何一个成员，这条汇总线都会高亮 —— 期望行为（它就是那些边的线）。
                        const selectedEdgeGroup = selectedUnits.has(edge)
                        const retrieved = retrievedFlags ? retrievedFlags[index] : true
                        const isBackground = scopedRender && !retrieved
                        // Retrieved (searched) single edges keep the saturated reaction
                        // hues (rotated among the first four so neighbouring hits stay
                        // distinguishable); background isoenzymes collapse to the plain
                        // `scope-background` tone.
                        //
                        // 合并单元不参与 `reaction-color-N` 轮转：它代表的是「某个来源的
                        // 一大批酶」，用来源色（`.merged-source-line.src-*`）才说得通，
                        // 也给用户一个和 Swiss-Prot 单条线一眼可辨的区别。
                        const reactionColorClass = edge.merged
                          ? `merged-source-line src-${edge.sourceType}`
                          : scopedRender
                            ? (retrieved ? `reaction-color-${retrievedColorOf![index]}` : 'scope-background')
                            : (expandedItems.length === 1 ? 'single-reaction' : `reaction-color-${index % 10}`)
                        const edgeEmphasized = selectedEdgeGroup || pathwayEdge
                        const baseStroke = edge.merged || (scopedRender && retrieved) ? 1.3 : isBackground ? 0.8 : 1.05
                        const expandedStroke = (selectedEdgeGroup ? 2.2 : pathwayEdge ? 1.7 : baseStroke) * edgeThickness
                        return (
                          <g key={edge.key} className={isBackground ? 'scope-miss-edge' : (scopedRender ? 'scope-hit-edge' : undefined)}>
                            <path
                              data-offset={offset} d={edgePath(source, target, offset)}
                              className={`expanded-edge live-expanded-edge ${reactionColorClass} ${isBackground ? 'scope-background' : ''} ${selectedEdgeGroup ? 'selected' : ''} ${pathwayEdge ? 'pathway' : ''}`}
                              style={{ strokeWidth: expandedStroke }}
                              data-flow={edge.directionMode}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => { event.stopPropagation(); openUnit(edge) }}
                            />
                            <FlowMark source={source} target={target} offset={offset} mode={edge.directionMode} />
                            <path data-offset={offset} d={edgePath(source, target, offset)} className="home-map-hit" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); openUnit(edge) }} />
                            <title>{edge.label} · {flowTitle(edge.directionMode, pair)}</title>
                            <text data-offset={offset} data-label-gap={1.4} x={(source.x + target.x) / 2 + offset * 0.34} y={(source.y + target.y) / 2 + offset * 0.45 - 1.4} className={`expanded-edge-label ${edgeEmphasized || expandedItems.length === 1 ? 'is-visible' : ''}`}>{edge.label}</text>
                          </g>
                        )
                      })}
                    </g>
                  )
                })}
                </g>
                ))}
              </g>

              <g className="home-map-nodes">
                {depthLayers.map(([depth, layer]) => (
                <g key={depth} data-depth={depth}>
                {layer.nodes.map((node) => {
                  const pairEndpoint = selectedPair?.sourceId === node.compoundId || selectedPair?.targetId === node.compoundId
                  const related = selectedNeighborIds.has(node.compoundId)
                  if ((focused ? related : pairEndpoint) !== foreground) return null
                  const distant = focused && !related
                  const nodeLabel = displayName(node.name, displayOrder)
                  const selected = pairEndpoint || node.compoundId === selectedNodeId
                  const highlighted = !selected && highlightedNodeIds.has(node.compoundId)
                  const searchAnchor = searchAnchorIds.has(node.compoundId)
                  const pathway = Boolean(activePathway?.compoundIds.includes(node.compoundId))
                  const neighbor = selectedNeighborIds.has(node.compoundId) && !selected
                  const pos = (nodeDragRef.current ? positionsRef.current : positions)[node.compoundId]
                  if (!pos) return null
                  const traceCurrent = Boolean(traceChain && node.compoundId === traceCurrentId)
                  const traceReachable = Boolean(traceChain && traceNextIds?.has(node.compoundId))
                  const traceGoal = Boolean(traceChain && node.compoundId === traceEndId)
                  const traceMuted = Boolean(traceChain && !traceChain.includes(node.compoundId) && !traceReachable && !traceGoal)
                  const emphasized = selected || highlighted || pathway
                  const displayNodeSize = nodeSize * (searchAnchor ? SEARCH_ANCHOR_SCALE : emphasized ? 1.07 : neighbor ? 1.04 : 1)
                  const showNodeLabel = !distant && !traceMuted && (traceCurrent || traceReachable || visibleLabelIds.has(node.compoundId))
                  return (
                    <g key={node.compoundId} style={starStyle(node.compoundId)} ref={(element) => { if (element) nodeElementsRef.current.set(node.compoundId, element); else nodeElementsRef.current.delete(node.compoundId) }} transform={`translate(${pos.x} ${pos.y})`} className={`home-map-node ${focusedChain && !(focusedStep ?? focusedChain).includes(node.compoundId) ? 'assistant-muted' : ''} ${distant ? 'is-distant' : ''} ${selected ? 'selected' : ''} ${highlighted ? 'highlighted' : ''} ${searchAnchor ? 'search-anchor' : ''} ${pathway ? 'pathway' : ''} ${neighbor ? 'neighbor' : ''} ${traceCurrent ? 'trace-current' : ''} ${traceReachable ? 'trace-reachable' : ''} ${traceGoal ? 'trace-goal' : ''} ${traceMuted ? 'trace-muted' : ''} ${activeNodeDragId === node.compoundId ? 'dragging' : ''}`}>
                      <circle
                        className="home-map-node-dot"
                        role="button" tabIndex={-1} aria-label={node.name}
                        aria-description={node.chebiId || node.compoundId}
                        aria-pressed={selected}
                        onKeyDown={(event) => {
                          if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return
                          const directions: Record<string, Point> = {
                            ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
                            ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
                          }
                          if (directions[event.key]) {
                            event.preventDefault()
                            focusMapDot(node.compoundId, directions[event.key])
                          }
                          if (event.key === 'Escape') {
                            event.preventDefault()
                            svgRef.current?.focus({ preventScroll: true })
                            clearPairSelection()
                          }
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            handleNodeSelect(node.compoundId)
                          }
                        }}
                        cx={0}
                        cy={0}
                        r={displayNodeSize}
                        onPointerDown={(event) => handleNodePointerDown(event, node, pos)}
                        onPointerMove={handleNodePointerMove}
                        onPointerUp={finishNodeDrag}
                        onPointerCancel={finishNodeDrag}
                        onLostPointerCapture={finishNodeDrag}
                      />
                      {(selected || (theme === 'light' && (highlighted || searchAnchor))) && (
                        <circle className="home-map-node-ring" cx={0} cy={0} r={selected ? displayNodeSize * 1.28 + 0.18 : displayNodeSize + 0.35} aria-hidden="true" />
                      )}
                      {traceGoal && traceReachable && (
                        <circle className="trace-goal-ring" cx={0} cy={0} r={displayNodeSize + 1.45} />
                      )}
                      {traceCurrent && (
                        <circle className="trace-current-ring" cx={0} cy={0} r={displayNodeSize + 1.45} />
                      )}
                      {traceReachable && !traceGoal && (
                        <circle className="trace-candidate-ring" cx={0} cy={0} r={displayNodeSize + 0.92} />
                      )}
                      {!distant && <text x={0} y={displayNodeSize + 3} className={`home-map-node-name ${showNodeLabel ? 'is-visible' : ''}`}>
                        {wrapCompoundLabel(nodeLabel.split(' · ')[0]).map((line, lineIndex) => (
                          <tspan key={`${node.compoundId}:label:${lineIndex}`} x={0} dy={lineIndex === 0 ? 0 : '1.2em'}>{line}</tspan>
                        ))}
                      </text>}
                    </g>
                  )
                })}
                </g>
                ))}
              </g>
              {foreground && selectedPair && fanSource && fanTarget && (
                <g ref={enzymeHitsRef} data-depth={depthById.get(selectedPair.sourceId) ?? 0} data-pair={selectedPairKey} fill="transparent" fillRule="evenodd" pointerEvents="fill" cursor="pointer"
                  onPointerDown={(event) => event.stopPropagation()}>
                  {drawnUnits.map((edge, index) => (
                    <path key={edge.key} d={enzymeBandPath(fanSource, fanTarget, index, drawnUnits.length)}
                      onClick={(event) => { event.stopPropagation(); openUnit(edge) }}>
                      <title>{edge.label} · {flowTitle(edge.directionMode, selectedPair)}</title>
                    </path>
                  ))}
                </g>
              )}
              </g>
              ))}
            </g>
          </svg>
        )}

        {!loading && !error && graph && <div ref={nodeHintRef} className="map-node-hint" hidden aria-hidden="true" />}
        {!loading && !error && graph && overview && (
          <svg
            className="atlas-overview"
            viewBox={`${overview.left} ${overview.top} ${overview.width} ${overview.height}`}
            preserveAspectRatio="none"
            role="group"
            aria-label={zh ? '星图总览，点击定位或拖动金框' : 'Atlas overview. Click to navigate or drag the gold frame.'}
            onPointerDown={startOverview}
            onPointerMove={moveOverview}
            onPointerUp={finishOverview}
            onPointerCancel={finishOverview}
            onLostPointerCapture={finishOverview}
          >
            {(focused && focus === 'dim' ? [1, 0] : [0]).map(layer => (
              <g key={layer} opacity={layer ? 0.18 : 1}>
                <path d={overviewPaths.lines[layer]} stroke="#98b9e3" strokeOpacity="0.52" strokeWidth="0.75" vectorEffect="non-scaling-stroke" />
                <path d={overviewPaths.dots[layer]} stroke="#ffe4ae" strokeWidth="2.6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              </g>
            ))}
            <rect ref={overviewWindowRef} fill="#ffd16a" fillOpacity="0.14" stroke="#ffda80" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
          </svg>
        )}

        {panelCollapsed && (selectedNode || (selectedPair && !pickerOpen)) && (
          <button
            type="button"
            className="atlas-dock-tab"
            onClick={() => setPanelCollapsed(false)}
            title={zh ? '展开隐藏的详情卡片' : 'Restore the hidden detail card'}
          >
            <PanelRightOpen size={15} />
            <span className="atlas-dock-tab-label">{dockLabel}</span>
          </button>
        )}
        {!panelCollapsed && !selectedPair && selectedNode && (
          <div ref={compoundPanelRef} className="compound-popover live-compound-popover map-draggable-panel" style={detailPanelStyle}>
            <div className="popover-heading map-panel-drag-handle" onPointerDown={handlePanelPointerDown} onPointerMove={handlePanelPointerMove} onPointerUp={finishPanelDrag} onPointerCancel={finishPanelDrag}>
              <div className="popover-id">{selectedNode.chebiId || selectedNode.compoundId} <TermHelp term="ChEBI" /></div>
              <div className="popover-heading-actions">
                {panelToggle}
                {selectedNode.chebiUrl ? (
                  <a className="popover-open-link" href={selectedNode.chebiUrl} target="_blank" rel="noreferrer" title={t("Open in ChEBI")}>
                    <ArrowUpRight size={20} />
                  </a>
                ) : null}
                <button className="popover-close-button" type="button" onClick={() => setSelectedNodeId(null)} title={t("Close compound card")}>
                  <X size={18} />
                </button>
              </div>
              <strong title={selectedNode.name}>{displayName(selectedNode.name, displayOrder)}</strong>
            </div>
            <div className="compound-structure">
              {compoundImageUrl(selectedNode) && !failedStructureIds.has(selectedNode.compoundId)
                ? <img src={compoundImageUrl(selectedNode) || undefined} alt={`${selectedNode.name} structure`} onError={() => setFailedStructureIds((current) => new Set(current).add(selectedNode.compoundId))} />
                : <div className="structure-unavailable">{t("No structure")}</div>}
            </div>
            <div className="popover-fields">
              <p><span>{t("ID :")}</span><strong>{selectedNode.compoundId}</strong></p>
              {selectedNode.averageMass && <p><span>{t("Mass :")}</span><strong>{selectedNode.averageMass}</strong></p>}
              {selectedNode.formula && <p><span>{t("Formula :")}</span><strong>{selectedNode.formula}</strong></p>}
              {selectedNode.smiles && (
                <details className="compound-smiles">
                  <summary>{t('Show SMILES')}</summary>
                  <code tabIndex={0} aria-label="SMILES">{selectedNode.smiles}</code>
                  <TermHelp term="SMILES" />
                  <button type="button" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(selectedNode.smiles!)
                      setCopiedSmiles(selectedNode.compoundId)
                      setSmilesCopyError(false)
                    } catch {
                      setSmilesCopyError(true)
                    }
                  }}>{t('Copy SMILES')}</button>
                  <span role="status">{smilesCopyError ? t('Copy failed. Select the text to copy manually.') : copiedSmiles === selectedNode.compoundId ? t('Copied') : ''}</span>
                </details>
              )}
            </div>
            {/* Compounds are not queueable: both Downloading-table pages export
                enzymes, and a compound has no enzyme to export. Compounds still
                appear in a route's exported Markdown diagram. */}
          </div>
        )}

        {!panelCollapsed && selectedPair && !pickerOpen && (
          <div ref={enzymeStackRef} className="enzyme-card-stack live-enzyme-stack map-draggable-panel" style={detailPanelStyle}>
            <div className="stack-heading map-panel-drag-handle" onPointerDown={handlePanelPointerDown} onPointerMove={handlePanelPointerMove} onPointerUp={finishPanelDrag} onPointerCancel={finishPanelDrag}>
              <div className="enzyme-count">
                {/* 折叠后仍报**真实酶数**，后面补一段渲染数 —— 否则 3,595 变成 61，
                    看起来像酶丢了。没有折叠时后半段不显示。 */}
                <span>{expandedLoading ? (zh ? '正在加载酶…' : 'Loading enzymes…') : zh ? `${expandedEdgeGroups.length} 种酶 · ${pairEdges.length || selectedPairTotal} 条边` : `${expandedEdgeGroups.length} enzymes${expandedRenderUnits.length < expandedEdgeGroups.length ? ` · ${expandedRenderUnits.length} shown` : ''} · ${pairEdges.length || selectedPairTotal} edge${(pairEdges.length || selectedPairTotal) === 1 ? '' : 's'}`}</span>
              </div>
              {panelToggle}
              <TermHelp term="EC" />
              <button className="stack-close-button" type="button" onClick={clearPairSelection} title={t("Close enzyme list")}>
                <X size={18} />
              </button>
              <strong>{flowTitle(pairMode(selectedPair), selectedPair)}</strong>
            </div>
            {edgeLoadFailed && <button className="atlas-tool" onClick={() => void selectPair(selectedPair)}>
              {zh ? '加载失败，点击重试' : 'Loading failed. Retry'}
            </button>}
            {(expandedRenderUnits.length > 1 || multiSelect) && (
              <div className="enzyme-selection-tools">
                <button type="button" className="atlas-tool" aria-pressed={multiSelect} onClick={() => {
                  if (multiSelect) {
                    setSelectedEdgeIds([])
                    setSelectedOnly(false)
                  }
                  setMultiSelect(!multiSelect)
                }}>
                  {zh ? '多选' : 'Multi-select'}{multiSelect && ` (${selectedUnits.size})`}
                </button>
                <button type="button" className="atlas-tool" disabled={!selectedUnits.size} aria-pressed={selectedOnly} onClick={() => setSelectedOnly(!selectedOnly)}>
                  {selectedOnly ? (zh ? '展开全部连线' : 'Show all lines') : (zh ? '只看选中连线' : 'Show selected only')}
                </button>
                {multiSelect && <SelectedEnzymeDownload units={selectedUnits} compoundLabel={compoundName} zh={zh} onQueueMany={onQueueMany} />}
              </div>
            )}
            {cardUnits.map((group) => {
              const selected = selectedUnits.has(group)
              const selectionLabel = selected && (
                <span className="enzyme-selection-label"><Check size={13} aria-hidden="true" />{zh ? '已选中' : 'Selected'}</span>
              )
              const edge = group.representative
              const badge = <small className="flow-badge" title={flowTitle(group.directionMode, selectedPair)}>
                {group.directionMode === 'undirected' ? (zh ? '方向未知' : 'Unknown') : flowSymbol[group.directionMode]}
              </small>
              const enzymeId = edge.card?.enzymeId || edge.enzymeId
              const blastHit = blastHitMap.get(enzymeId)
              const queued = isQueued(enzymeId)
              const queueEntity = homeEnzymeToEntity(edge, enzymeId, compoundName(edge.sourceCompoundId), compoundName(edge.targetCompoundId))
              if (group.merged) {
                const members = group.members ?? []
                const singleMember = members.length === 1 ? members[0] : null
                return (
                  <article
                    key={group.key}
                    className={`enzyme-card enzyme-card-merged src-${group.sourceType} ${selected ? 'selected' : ''}`}
                  >
                    <button className="card-check" type="button" onClick={() => openMergedUnit(group)} title={t('All {count} entries in this group', { count: members.length })}>
                      <Layers size={18} />
                    </button>
                    <button className="enzyme-card-copy" type="button" aria-pressed={selected} onClick={() => openUnit(group)}>
                      {selectionLabel}
                      <h3 title={singleMember ? (singleMember.representative.card?.primaryName || singleMember.label) : t(sourceLabel(group.sourceType || ''))}>{singleMember ? (singleMember.representative.card?.primaryName || singleMember.label) : `${t(sourceLabel(group.sourceType || ''))} · ${members.length.toLocaleString()} ${t('entries')}`}</h3>
                      {badge}
                      {singleMember && <p title={singleMember.representative.card?.organismName || undefined}>{singleMember.representative.card?.organismName ? displayName(singleMember.representative.card.organismName, displayOrder, true) : t('Unknown organism')}</p>}
                    </button>
                    <div className="enzyme-card-meta">
                      <button type="button" onClick={() => openMergedUnit(group)}>{t("Show all")}</button>
                    </div>
                  </article>
                )
              }
              return (
                <article key={group.key} className={`enzyme-card ${selected ? 'selected' : ''}`}>
                  <button
                    className="card-check"
                    type="button"
                    aria-pressed={queued}
                    title={t(queued ? 'Remove from download list' : 'Add to download list')}
                    onClick={() => onToggleQueue(queueEntity)}
                  >
                    {queued ? <Check size={18} /> : <ListPlus size={18} />}
                  </button>
                  <button className="enzyme-card-copy" type="button" aria-pressed={selected} onClick={() => openUnit(group)}>
                    {selectionLabel}
                    <h3 title={edge.card?.primaryName || edge.label}>{edge.card?.primaryName || edge.label}</h3>
                    {badge}
                    {blastHit && (
                      <span className="enzyme-card-blast-chip" title={t("BLAST E-value")}>E-value {formatScopeEValue(blastHit.eValue)}</span>
                    )}
                    <p title={edge.card?.organismName || undefined}>{edge.card?.organismName ? displayName(edge.card.organismName, displayOrder, true) : t('Unknown organism')}</p>
                  </button>
                  <div className="enzyme-card-meta">
                    <button type="button" onClick={() => onOpenEnzyme(enzymeId)}>{t("Detail")}</button>
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {searchMode === 'pathway' && pathwaySession && !traceChain && !detailOpen && !selectedPair && !selectedNode && (
          <div className="pathway-result-card live-pathway-card map-draggable-panel" style={panelStyle}>
            <div className="stack-heading pathway-heading map-panel-drag-handle" onPointerDown={handlePanelPointerDown} onPointerMove={handlePanelPointerMove} onPointerUp={finishPanelDrag} onPointerCancel={finishPanelDrag}>
              <div>
                <strong>{t("Pathway results")}</strong>
                <span>{t('{count} routes', { count: pathwaySession.total })} · {pathwaySession.query}</span>
              </div>
              <div className="pathway-heading-actions">
                <button className="stack-close-button" type="button" onClick={clearSearchEverywhere} title={t("Close pathway results and clear the search")}>
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="pathway-card-list">
              {pathwaySession.cards.map((card, index) => {
                const isActive = card.pathwayId === selectedPathwayId
                const firstId = card.compoundIds[0]
                const lastId = card.compoundIds[card.compoundIds.length - 1]
                const queued = isQueued(card.pathwayId)
                const queueEntity: Entity = {
                  id: card.pathwayId,
                  kind: 'pathway',
                  name: `${compoundName(firstId)} → ${compoundName(lastId)}`,
                  subtitle: t('{steps} steps · {compounds} compounds', { steps: card.stepCount, compounds: card.compoundIds.length }),
                  description: card.summary,
                  tags: ['Pathway'],
                  fields: [],
                  related: [],
                  pathway: {
                    startId: firstId,
                    endId: lastId,
                    compoundIds: card.compoundIds,
                    compoundNames: card.compoundIds.map((cid) => compoundName(cid)),
                    stepCount: card.stepCount,
                  },
                }
                return (
                  <div key={card.pathwayId} className={`pathway-card-row ${isActive ? 'is-active' : ''}`}>
                    <button
                      type="button"
                      className="pathway-card-main"
                      onClick={() => openPathwayDetail(card)}
                      title={`${t("View this route's detail")}: ${card.summary}`}
                    >
                      <span className="pathway-row-index">{index + 1}</span>
                      <span className="pathway-row-main">
                        <span className="pathway-row-summary">{compoundName(firstId)} → {compoundName(lastId)}</span>
                        <span className="pathway-row-meta">
                          {card.stepCount} {t('steps')} · {routeStatus(card.compoundIds)}
                        </span>
                      </span>
                      <ChevronRight size={14} className="pathway-row-chevron" />
                    </button>
                    <button
                      type="button"
                      className={`pathway-queue-toggle ${queued ? 'is-queued' : ''}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        onToggleQueue(queueEntity)
                      }}
                      aria-pressed={queued}
                      title={queued ? t('Remove route from downloading table') : t('Add route to downloading table')}
                    >
                      {queued ? <Check size={14} /> : <ListPlus size={16} />}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {selectedLibraryItem && !selectedPair && !selectedNode && !activePathway && (
          <div className="library-result-card live-library-card map-draggable-panel" style={panelStyle}>
            <div className="stack-heading library-heading map-panel-drag-handle" onPointerDown={handlePanelPointerDown} onPointerMove={handlePanelPointerMove} onPointerUp={finishPanelDrag} onPointerCancel={finishPanelDrag}>
              <div>
                <strong>{selectedLibraryItem.name}</strong>
                <span>{selectedLibraryItem.subtitle}</span>
              </div>
              <button className="stack-close-button" type="button" onClick={() => setSelectedLibraryItem(null)} title={t("Close result card")}>
                <X size={18} />
              </button>
            </div>
            <p>{selectedLibraryItem.description}</p>
            <div className="library-field-list">
              {selectedLibraryItem.fields.slice(0, 6).map((field) => (
                <div key={`${selectedLibraryItem.id}:${field.label}`}>
                  <span>{field.label}</span>
                  <strong>{field.value}</strong>
                </div>
              ))}
            </div>
            {selectedLibraryItem.kind === 'enzyme' && (
              <button className="library-open-button" type="button" onClick={() => onOpenEnzyme(selectedLibraryItem.id)}>
                {t("Open detail")}
              </button>
            )}
          </div>
        )}

        {detailOpen && pathwayDetail && (
          <div className="pw-detail-bar" role="region" aria-label={t("Route detail")}>
            <button className="pw-detail-back" type="button" onClick={closePathwayDetail} title={t("Back to pathway results")}>
              <ArrowLeft size={14} />
              <span>{t("Back to results")}</span>
            </button>
            <div className="pw-detail-summary">
              <strong>
                {compoundName(pathwayDetail.chain[0])}
                <span className="pw-detail-summary-arrow"> → </span>
                {compoundName(pathwayDetail.chain[pathwayDetail.chain.length - 1])}
              </strong>
              <span className="pw-detail-meta">
                {pathwayDetail.card.stepCount} {t('steps')} · {routeStatus(pathwayDetail.chain)}
              </span>
            </div>
            <button
              className="pw-detail-download"
              type="button"
              onClick={openPicker}
              disabled={pickerOpen}
              aria-label={t("Add route to downloading table")}
              title={t("Pick an enzyme for each step, then add to the downloading table")}
            >
              <ListPlus size={16} />
              <span>{t("Add to list")}</span>
            </button>
          </div>
        )}

        {pickerOpen && pathwayDetail && detailSteps.length > 0 && (
          <PathwayEnzymePickerDrawer
            onSelection={setAssistantSelection}
            card={pathwayDetail.card}
            steps={detailSteps}
            activeStepIndex={pickerStepIndex}
            onActiveStepChange={setPickerActiveStep}
            groupEdges={pickerGroupEdges}
            groupLoadingIds={pickerGroupLoading}
            onClose={closePicker}
            onOpenEnzyme={onOpenEnzyme}
            onAdd={(entity) => {
              onToggleQueue(entity)
              closePicker()
            }}
          />
        )}

        {mergedUnit && (
          <MergedEnzymeDrawer
            key={mergedUnit.key}
            unit={mergedUnit}
            compoundLabel={compoundName}
            onClose={() => setMergedUnit(null)}
            onOpenEnzyme={onOpenEnzyme}
            onToggleQueue={(entry) => onToggleQueue(entry)}
            isQueued={isQueued}
            onQueueMany={onQueueMany}
          />
        )}
      </section>
    </div>
  )
}

/* ---------------------------------------------------------------------------
 * Pathway-mode form, rendered in place of the enzyme search field.
 *
 * The slot text is *borrowed* from the parent (`initialDraft`), because this
 * component unmounts whenever the search console collapses or the user flips
 * back to enzyme mode. The parent's copy is a ref, so typing here never
 * re-renders the map.
 * ------------------------------------------------------------------------- */
function PathwaySearchComposer({
  busy,
  externalError,
  initialDraft,
  onDraftChange,
  onRun,
  onDismissError,
}: {
  busy: boolean
  externalError: string | null
  initialDraft: PathwayDraft
  onDraftChange: (draft: PathwayDraft) => void
  onRun: (payload: PathwayComposerPayload) => void
  onDismissError: () => void
}) {
  const t = useT()
  type ComposerSlot = PathwayComposerSlot
  type ActiveField = { field: 'start' | 'end' | 'via'; viaIndex: number }
  const newSlot = (): ComposerSlot => ({ id: null, text: '' })
  const [start, setStart] = useState<ComposerSlot>(() => initialDraft.start)
  const [end, setEnd] = useState<ComposerSlot>(() => initialDraft.end)
  const [vias, setVias] = useState<ComposerSlot[]>(() => initialDraft.vias)
  const [active, setActive] = useState<ActiveField | null>(null)
  const [suggestions, setSuggestions] = useState<CompoundSuggestion[]>([])
  const [suggestionsLoading, setSuggestionsLoading] = useState(false)

  useEffect(() => {
    onDraftChange({ start, end, vias })
  }, [start, end, vias, onDraftChange])

  const activeText = active
    ? active.field === 'start'
      ? start.text
      : active.field === 'end'
        ? end.text
        : vias[active.viaIndex]?.text ?? ''
    : ''

  const isSlotActive = (field: ActiveField['field'], viaIndex: number) => {
    if (!active || active.field !== field) return false
    return field !== 'via' || active.viaIndex === viaIndex
  }

  const updateStartText = (value: string) => {
    setStart({ id: null, text: value })
    onDismissError()
  }
  const updateEndText = (value: string) => {
    setEnd({ id: null, text: value })
    onDismissError()
  }
  const updateViaText = (index: number, value: string) => {
    setVias((prev) => prev.map((via, itemIndex) => (itemIndex === index ? { id: null, text: value } : via)))
    onDismissError()
  }

  const pickSuggestion = (item: CompoundSuggestion) => {
    if (!active) return
    const slot = { id: item.compoundId, text: item.name }
    if (active.field === 'start') setStart(slot)
    else if (active.field === 'end') setEnd(slot)
    else {
      setVias((prev) => prev.map((via, itemIndex) => (itemIndex === active.viaIndex ? slot : via)))
    }
    setActive(null)
    setSuggestions([])
    onDismissError()
  }

  const addVia = () => {
    setVias((prev) => [...prev, newSlot()])
    setActive(null)
    setSuggestions([])
    onDismissError()
  }

  const removeVia = (index: number) => {
    setVias((prev) => prev.filter((_, itemIndex) => itemIndex !== index))
    setActive(null)
    setSuggestions([])
    onDismissError()
  }

  const moveVia = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= vias.length) return
    setVias((prev) => {
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
    setActive(null)
    setSuggestions([])
    onDismissError()
  }

  /** Swap the two endpoints, `id` included — the resolved compound must travel
   *  with its text, otherwise a swapped slot would keep the old compound's id
   *  and `submit` would send the text and the id of two different compounds. */
  const swapEndpoints = () => {
    setStart(end)
    setEnd(start)
    setActive(null)
    setSuggestions([])
    onDismissError()
  }

  const canRun = !busy && start.text.trim().length > 0 && end.text.trim().length > 0
  const canSwap = start.text.trim().length > 0 || end.text.trim().length > 0

  const submit = () => {
    if (!canRun) return
    onDismissError()
    onRun({
      startCompoundId: start.id || start.text.trim(),
      endCompoundId: end.id || end.text.trim(),
      viaCompoundIds: vias.map((via) => (via.id || via.text.trim())).filter((value) => value.length > 0),
    })
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      if (suggestions.length > 0) {
        pickSuggestion(suggestions[0])
      } else {
        setActive(null)
        setSuggestions([])
      }
      return
    }
    if (event.key === 'Escape') {
      setActive(null)
      setSuggestions([])
    }
  }

  useEffect(() => {
    const query = activeText.trim()
    if (!active || query.length < 2) {
      setSuggestions([])
      setSuggestionsLoading(false)
      return
    }
    let cancelled = false
    setSuggestionsLoading(true)
    const timer = window.setTimeout(() => {
      suggestCompounds(query, 10)
        .then((items) => {
          if (cancelled) return
          setSuggestions(items)
        })
        .catch(() => {
          if (!cancelled) setSuggestions([])
        })
        .finally(() => {
          if (!cancelled) setSuggestionsLoading(false)
        })
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [active, activeText])

  const renderSlot = (
    key: string,
    badge: string,
    field: ActiveField,
    value: string,
    onChange: (value: string) => void,
    options?: {
      className?: string
      onRemove?: () => void
      onMove?: (delta: number) => void
      canMoveUp?: boolean
      canMoveDown?: boolean
    },
  ) => (
    <div className={`pw-slot-chip${options?.className ? ` ${options.className}` : ''}`} key={key}>
      <span className="pw-slot-badge">{field.field === 'via' ? t('Via {index}', { index: field.viaIndex + 1 }) : t(badge)}</span>
      <div className="pw-slot-control">
        <input
          className="pw-slot-input"
          value={value}
          placeholder={t('Compound name or ID')}
          onFocus={() => setActive(field)}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        {isSlotActive(field.field, field.viaIndex) && activeText.trim().length >= 2 && (
          <PathwaySuggestions items={suggestions} loading={suggestionsLoading} onPick={pickSuggestion} />
        )}
      </div>
      {options?.onRemove && (
        <div className="pw-slot-actions">
          {options.onMove && (
            <>
              <button
                className="pw-via-move"
                type="button"
                onClick={() => options.onMove?.(-1)}
                disabled={!options.canMoveUp}
                title={t("Move intermediate up")}
                aria-label={t("Move intermediate up")}
              >
                <ChevronUp size={14} />
              </button>
              <button
                className="pw-via-move"
                type="button"
                onClick={() => options.onMove?.(1)}
                disabled={!options.canMoveDown}
                title={t("Move intermediate down")}
                aria-label={t("Move intermediate down")}
              >
                <ChevronDown size={14} />
              </button>
            </>
          )}
          <button className="pw-slot-remove" type="button" onClick={options.onRemove} title={t("Remove this intermediate")} aria-label={t("Remove this intermediate")}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  )

  return (
    <div
      className="home-pathway-form"
      onBlur={(event) => {
        const next = event.relatedTarget
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
          setActive(null)
          setSuggestions([])
        }
      }}
    >
      {renderSlot('slot:start', 'Start', { field: 'start', viaIndex: -1 }, start.text, updateStartText, {
        className: 'pw-endpoint pw-endpoint-start',
      })}
      <button
        className="pw-swap-ends"
        type="button"
        onClick={swapEndpoints}
        disabled={!canSwap}
        title={t("Swap the start and end compounds")}
        aria-label={t("Swap the start and end compounds")}
      >
        <ArrowLeftRight size={16} />
      </button>
      {renderSlot('slot:end', 'End', { field: 'end', viaIndex: -1 }, end.text, updateEndText, {
        className: 'pw-endpoint pw-endpoint-end',
      })}
      {vias.map((via, index) =>
        renderSlot(
          `slot:via:${index}`,
          `Via ${index + 1}`,
          { field: 'via', viaIndex: index },
          via.text,
          (value) => updateViaText(index, value),
          {
            className: 'pw-via-row',
            onRemove: () => removeVia(index),
            onMove: (delta) => moveVia(index, delta),
            canMoveUp: index > 0,
            canMoveDown: index < vias.length - 1,
          },
        ),
      )}
      <div className="home-pathway-footer">
        <button className="pw-add-via" type="button" onClick={addVia} title={t("Add an intermediate compound the chain must pass through")}>
          <Plus size={15} /> {t('Add via')}
        </button>
        <span className="pw-composer-hint">{t("≤ 6 steps · via order kept")}</span>
      </div>
      <button className="pw-run" type="button" disabled={!canRun} onClick={submit} title={t("Run pathway search")}>
        {busy ? <Loader2 size={15} className="spin" /> : null}
        {t(busy ? 'Searching…' : 'Find pathways')}
      </button>
      {externalError && (
        <div className="pw-composer-status is-error" role="status">
          <X size={13} /> {t(externalError)}
        </div>
      )}
    </div>
  )
}

/** Per-slot autocomplete dropdown fed by GET /compounds/suggest. */
function PathwaySuggestions({
  items,
  loading,
  onPick,
}: {
  items: CompoundSuggestion[]
  loading: boolean
  onPick: (item: CompoundSuggestion) => void
}) {
  const t = useT()
  if (loading && items.length === 0) {
    return (
      <div className="pw-slot-suggestions" onPointerDown={(event) => event.preventDefault()}>
        <div className="pw-suggest-placeholder"><Loader2 size={13} className="spin" /> {t('Looking up compounds…')}</div>
      </div>
    )
  }
  return (
    <div className="pw-slot-suggestions" onPointerDown={(event) => event.preventDefault()}>
      {items.length > 0 ? (
        items.map((item) => (
          <button key={item.compoundId} type="button" onClick={() => onPick(item)}>
            <strong>{item.name}</strong>
            <small>{item.chebiId || item.compoundId}</small>
          </button>
        ))
      ) : (
        <div className="pw-suggest-placeholder">{t("No matching compounds in the library.")}</div>
      )}
    </div>
  )
}

/** Left-rail modules of the enzyme detail page. Order drives both the rail and
 *  the scroll-spy, so they can never drift apart. */
const ENZYME_MODULES = [
  { id: 'basic', label: 'Basic Information' },
  { id: 'reactions', label: 'Reactions' },
  { id: 'sequence', label: 'Sequence' },
  { id: 'process', label: 'Biological Process' },
  { id: 'xref', label: 'Cross-references' },
  { id: 'references', label: 'References' },
] as const

/** Masses reach us as numbers on the enzyme but as numeric strings on isoforms
 *  ("48114.9"), so normalise before any arithmetic. */
function parseMass(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const value = typeof raw === 'number' ? raw : Number.parseFloat(String(raw).replace(/[^0-9.eE+-]/g, ''))
  return Number.isFinite(value) ? value : null
}

/** Signed delta chip text; null when there is nothing to report. */
function formatDelta(value: number, unit: string, digits: number): string | null {
  const threshold = digits === 0 ? 0.5 : 0.5 * Math.pow(10, -digits)
  if (!Number.isFinite(value) || Math.abs(value) < threshold) return null
  const sign = value > 0 ? '+' : '−'
  return `${sign}${Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: digits })} ${unit}`
}

/** Sequence comparison ignores the line wrapping the backend uses for display. */
function normalizeSequence(raw: string | null | undefined): string {
  return (raw || '').replace(/\s+/g, '').toUpperCase()
}

// Some sources append the same EC number to every alias and also list
// short names in parentheses in the primary name. Keep the original data for export.
function displayAliases({ primaryName, secondaryNames }: EnzymeDetailData) {
  const primary = primaryName.trim()
  const ec = primary.match(/\s+\(EC [\d.-]+\)$/)?.[0]
  const shortName = (name: string) => ec && name.endsWith(ec) ? name.slice(0, -ec.length).trim() : name
  const aliases = new Set(secondaryNames.map(name => shortName(name.trim())))
  return [...aliases].filter(name => name && name !== shortName(primary) && !primary.includes(`(${name})`))
}

export function EnzymeDetailView({ enzymeId, showReferences, onBack, onOpenLibrary, onToggleQueue, isQueued }: {
  enzymeId: string | null
  showReferences?: boolean
  onBack: () => void
  onOpenLibrary: () => void
  onToggleQueue: (entry: string | Entity) => void
  isQueued: (id: string) => boolean
}) {
  const t = useT()
  const { lang } = useLang()
  const zh = lang === 'zh'
  const [detail, setDetail] = useState<EnzymeDetailData | null>(null)
  const [error, setError] = useState<'missing' | 'failed' | null>(null)
  const [retry, setRetry] = useState(0)
  const [activeModule, setActiveModule] = useState<string>(ENZYME_MODULES[0].id)
  /** The element that actually scrolls — the page itself is locked by
   *  `html:has(.home-map-page) { overflow: hidden }`. */
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [showRecordBar, setShowRecordBar] = useState(false)
  const basicHeader = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = scrollRef.current
    const header = basicHeader.current
    if (!root || !header) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.rootBounds?.height) {
        setShowRecordBar(!entry.isIntersecting && entry.boundingClientRect.bottom <= entry.rootBounds.top)
      }
    }, { root })
    observer.observe(header)
    return () => observer.disconnect()
  }, [detail])

  /** While a rail jump is scrolling, the spy stays out of the way so the
   *  clicked entry keeps the highlight instead of flickering to whatever
   *  section passes the reading line on the way. */
  const spyLockedRef = useRef(false)
  const spyReleaseTimer = useRef<number | null>(null)
  const [copyNotice, setCopyNotice] = useState<{ x: number; y: number; key: number; failed?: boolean } | null>(null)
  const copyNoticeTimer = useRef<number | null>(null)

  useEffect(() => () => {
    if (copyNoticeTimer.current) window.clearTimeout(copyNoticeTimer.current)
  }, [])

  useEffect(() => {
    if (!enzymeId) return
    let cancelled = false
    setError(null)
    setDetail(null)
    loadEnzymeDetail(enzymeId)
      .then((payload) => { if (!cancelled) setDetail(payload) })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError && err.code === 'NOT_FOUND' ? 'missing' : 'failed')
      })
    return () => { cancelled = true }
  }, [enzymeId, retry])

  /** Honor a direct link to evidence once the requested record is rendered. */
  useEffect(() => {
    if (showReferences && detail?.enzymeId === enzymeId) {
      scrollRef.current?.querySelector<HTMLElement>('#enzyme-module-references')?.scrollIntoView({ block: 'start' })
    } else {
      setActiveModule(ENZYME_MODULES[0].id)
      scrollRef.current?.scrollTo({ top: 0 })
    }
  }, [enzymeId, detail, showReferences])

  /** Scroll spy: highlight the rail entry of the module the reader is looking
   *  at. Bound to the inner container because the window never scrolls here.
   *  The reading line sits at mid-height rather than at the container top:
   *  short trailing modules (cross-references, references) can never reach the
   *  top, so a top-pinned line leaves them unreachable by scrolling, and a
   *  bottom fallback then lets the last module steal the highlight a moment
   *  after the reader clicked a short one above it. */
  useEffect(() => {
    const container = scrollRef.current
    if (!container || !detail) return
    const release = () => {
      if (spyReleaseTimer.current) window.clearTimeout(spyReleaseTimer.current)
      spyReleaseTimer.current = window.setTimeout(() => {
        spyLockedRef.current = false
        spyReleaseTimer.current = null
      }, 160)
    }
    const sync = () => {
      if (spyLockedRef.current) {
        release()
        return
      }
      const containerTop = container.getBoundingClientRect().top
      const readingLine = containerTop + container.clientHeight * 0.5
      let current: string = ENZYME_MODULES[0].id
      for (const module of ENZYME_MODULES) {
        const node = container.querySelector<HTMLElement>(`[data-module="${module.id}"]`)
        if (node && node.getBoundingClientRect().top <= readingLine) current = module.id
      }
      setActiveModule(current)
    }
    sync()
    container.addEventListener('scroll', sync, { passive: true })
    return () => {
      container.removeEventListener('scroll', sync)
      if (spyReleaseTimer.current) window.clearTimeout(spyReleaseTimer.current)
      spyReleaseTimer.current = null
      spyLockedRef.current = false
    }
  }, [detail])

  const jumpToModule = (id: string) => {
    // Set first so the rail answers the click immediately, before the smooth
    // scroll settles.
    setActiveModule(id)
    spyLockedRef.current = true
    if (spyReleaseTimer.current) window.clearTimeout(spyReleaseTimer.current)
    spyReleaseTimer.current = window.setTimeout(() => {
      spyLockedRef.current = false
      spyReleaseTimer.current = null
    }, 900)
    const node = scrollRef.current?.querySelector<HTMLElement>(`[data-module="${id}"]`)
    node?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const queued = enzymeId ? isQueued(enzymeId) : false
  const aliases = detail ? displayAliases(detail) : []
  // Some records only carry the canonical sequence on their isoform rows.
  const canonicalSequence = detail?.sequence || detail?.isoforms.find((isoform) => isoform.canonicalSequence)?.canonicalSequence || null
  const sequenceRows = canonicalSequence ? formatSequenceRows(canonicalSequence) : []
  const sequenceXrefRows = pairSequenceLinks(detail?.sequenceLinks || [])
  const canonicalKey = normalizeSequence(canonicalSequence)
  const canonicalLengthValue = detail?.length ?? detail?.isoforms.find((isoform) => isoform.canonicalLength)?.canonicalLength ?? (canonicalKey.length || null)
  const canonicalMassValue = parseMass(detail?.mass) ?? parseMass(detail?.isoforms.find((isoform) => isoform.canonicalMass)?.canonicalMass)
  const isoforms = detail?.isoforms || []
  // UniProt numbers the canonical sequence as isoform -1, so the rows routinely
  // include a variant that *is* the canonical — same residues, same length, and
  // a mass differing only by rounding (48115 vs 48114.9). Listing it as its own
  // block would print the sequence twice under a meaningless "No length
  // difference" chip, so it is folded into the canonical block and merely
  // supplies its isoform id.
  const canonicalIsoform = canonicalKey ? isoforms.find((isoform) => normalizeSequence(isoform.sequence) === canonicalKey) || null : null
  const variantIsoforms = canonicalIsoform ? isoforms.filter((isoform) => isoform !== canonicalIsoform) : isoforms

  const handleCopySequence = async (sequence: string, point: { clientX: number; clientY: number }) => {
    // Keep the pill wholly on-screen even when the button sits near an edge.
    const margin = 60
    const at = {
      x: Math.min(Math.max(point.clientX, margin), window.innerWidth - margin),
      y: Math.max(point.clientY, margin),
      key: Date.now(),
    }
    const showNotice = (failed?: boolean) => {
      setCopyNotice(failed ? { ...at, failed } : at)
      if (copyNoticeTimer.current) window.clearTimeout(copyNoticeTimer.current)
      copyNoticeTimer.current = window.setTimeout(() => setCopyNotice(null), 1500)
    }
    if (!sequence || !navigator.clipboard?.writeText) {
      showNotice(true)
      return
    }
    try {
      await navigator.clipboard.writeText(sequence)
    } catch {
      showNotice(true)
      return
    }
    showNotice()
  }

  if (!detail) {
    const missing = error === 'missing' || !enzymeId
    return (
      <div className="home-map-page enzyme-atlas-page">
        <section className="enzyme-detail-state" role="status">
          {error || missing ? (
            <>
              <Dna size={32} aria-hidden="true" />
              <h1>{missing
                ? (zh ? '未找到酶记录' : 'Enzyme record not found')
                : (zh ? '暂时无法加载酶详情' : 'Could not load enzyme details')}</h1>
              <p>{missing
                ? (zh ? `请核对编号 ${enzymeId ?? ''}，或在检索库中搜索名称。` : `Check the ID ${enzymeId ?? ''} or search the library by name.`)
                : (zh ? '请检查网络连接后重试。' : 'Check your connection and try again.')}</p>
              <div>
                <button type="button" className="enzyme-back-button" onClick={onBack}><ArrowLeft size={15} />{zh ? '返回上一页' : 'Go back'}</button>
                {!missing && <button type="button" onClick={() => setRetry(n => n + 1)}>{t('Retry')}</button>}
                <button type="button" onClick={onOpenLibrary}>{zh ? '前往检索库' : 'Search library'}</button>
              </div>
            </>
          ) : <><NodeLinkSpin size="sm" /> {t('Loading enzyme detail...')}</>}
        </section>
      </div>
    )
  }

  const accession = detail.uniprotId || detail.databaseCode || detail.enzymeId
  const queueButton = (
    <button
      className="secondary-button"
      type="button"
      aria-pressed={queued}
      title={t(queued ? 'Remove from download list' : 'Add to download list')}
      onClick={() => onToggleQueue(enzymeDetailQueueEntity(detail))}
    >
      {queued ? <Check size={16} /> : <ListPlus size={16} />}
      {t(queued ? 'Queued' : 'Add to list')}
    </button>
  )

  return (
    <div className="home-map-page enzyme-atlas-page">
      <section className="enzyme-atlas-stage">
        {/* Same anatomy as the home map / search table top bar. */}
        <header className="graph-top-nav enzyme-topnav page-toolbar">
          {/* 品牌按钮原来是「返回」（onBack 是一次真正的历史回退），
              品牌移到全局栏之后，这里换成一个显式的返回键，别把功能一起删掉。 */}
          <div className="enzyme-topnav-slot">
            <button className="enzyme-back-button" type="button" onClick={onBack} aria-label={t('Back to results')} title={t('Back to results')}>
              <ArrowLeft size={15} />
              <span>{t('Back')}</span>
            </button>
            {showRecordBar && <>
              <div className="enzyme-record-context">
                <strong>{accession}</strong>
                <span title={detail.primaryName || undefined}>{detail.primaryName}</span>
                <i title={detail.organismName || undefined}>{detail.organismName}</i>
              </div>
              {queueButton}
            </>}
          </div>
        </header>

        <div className="enzyme-atlas-body">
          <aside className="enzyme-module-rail" aria-label={t("Enzyme detail sections")}>
            <div className="enzyme-module-rail-title">{t("Sections")}</div>
            <nav>
              {ENZYME_MODULES.map((module) => (
                <button
                  key={module.id}
                  type="button"
                  className={activeModule === module.id ? 'is-active' : ''}
                  aria-current={activeModule === module.id ? 'true' : undefined}
                  onClick={() => jumpToModule(module.id)}
                >
                  {t(module.label)}
                </button>
              ))}
            </nav>
          </aside>

          <div className="enzyme-atlas-main" ref={scrollRef}>
            <div className="enzyme-detail-page">
              {detail && (
                <>
                  <section className="enzyme-module" data-module="basic" id="enzyme-module-basic">
                    <div ref={basicHeader} className="section-title-row enzyme-basic-header">
                      <h1>{t("Basic Information")}</h1>
                      <div className="detail-hero-actions">
                        {queueButton}
                      </div>
                    </div>
                    <div className="detail-card main-detail-card">
                      <dl className="detail-facts">
                        <div><dt>{t("Enzyme name")}</dt><dd>{displayValue(detail.primaryName)}</dd></div>
                        {aliases.length > 0 && (
                          <div><dt>{t("Secondary Names")}</dt><dd>{aliases.join(zh ? '、' : ' · ')}</dd></div>
                        )}
                        <div><dt>{t("Library code")}</dt><dd className="record-id">{displayValue(detail.databaseCode)}</dd></div>
                        <div><dt>{t("Species")}</dt><dd>{displayValue(detail.organismName)}</dd></div>
                        <div>
                          <dt>UniProt</dt>
                          <dd className="record-id">{detail.uniprotId ? (
                            <a href={detail.uniprotUrl || `https://www.uniprot.org/uniprotkb/${detail.uniprotId}`} target="_blank" rel="noreferrer">
                              {detail.uniprotId} <ExternalLink size={13} />
                            </a>
                          ) : '—'}</dd>
                        </div>
                        <div><dt>{t("Data source")}</dt><dd>{displayValue(detail.sourceType && t(sourceLabel(detail.sourceType)))}</dd></div>
                        <div><dt>{t("Enzyme review")}</dt><dd>{displayValue(detail.reviewStatus && t(reviewStatusLabel(detail.reviewStatus)))}</dd></div>
                        <div><dt>{t("Gene name")}</dt><dd>{displayValue(detail.gene?.geneName)}</dd></div>
                        <div><dt>{t("Length")}</dt><dd>{canonicalLengthValue ? `${canonicalLengthValue} aa` : '—'}</dd></div>
                        <div><dt>{t('Mass (Da)')}</dt><dd>{canonicalMassValue != null ? Math.round(canonicalMassValue).toLocaleString() : '—'}</dd></div>
                        <div><dt>{t("DeepSolNet prediction score")}</dt><dd>{detail.deepSolnetScore != null ? detail.deepSolnetScore.toFixed(3) : '—'}</dd></div>
                        <div><dt>{t("Membrane")}</dt><dd>{t(membraneLabel(detail.membrane))}</dd></div>
                      </dl>
                    </div>
                  </section>

                  {/* 2. 反应信息 */}
                  <section className="enzyme-module" data-module="reactions" id="enzyme-module-reactions">
                    <div className="section-title-row"><h3>{t("Reactions")}</h3></div>
                    {detail.reactions.length > 0 ? (
                      <div className="reaction-list">
                        {detail.reactions.map((reaction) => (
                          <article key={reaction.reactionId} className="reaction-card">
                            <div className="reaction-card-head">
                              <div><strong>{reaction.equation}</strong><p>{reactionDirectionLabel(reaction.direction, zh)}</p></div>
                              {reaction.rheaUrl ? <a href={reaction.rheaUrl} target="_blank" rel="noreferrer">{displayValue(reaction.rheaId)} <ExternalLink size={12} /></a> : <span>{displayValue(reaction.rheaId)}</span>}
                            </div>
                            <div className="reaction-meta-grid">
                              <div><span>EC</span><strong>{displayValue(reaction.ecNumber)}</strong></div>
                              <div className="is-smiles"><span>SMILES</span><strong>{displayValue(reaction.smiles)}</strong></div>
                              {/* Deliberately NOT "Source type": a reaction is a shared
                                  objective entity, so etl_reactions stamps every reaction row
                                  swiss_prot/official regardless of which enzyme referenced it.
                                  Labelling it plainly made a TrEMBL enzyme look Swiss-Prot —
                                  the enzyme's own source is the "Data source" fact above. */}
                              <div title={t("The reaction's own source. Reactions are shared between enzymes, so this is always Swiss-Prot even when the enzyme above is TrEMBL.")}>
                                <span>{t("Reaction source")}</span><strong>{displayValue(reaction.sourceType && t(sourceLabel(reaction.sourceType)))}</strong>
                              </div>
                              <div><span>{t("Reaction review")}</span><strong>{displayValue(reaction.reviewStatus && t(reviewStatusLabel(reaction.reviewStatus)))}</strong></div>
                            </div>
                            <div className="reaction-compounds">
                              <div><span>{t("Substrates")}</span><div className="tag-row compact">{reaction.substrates.map((compound) => <CompoundTag key={compound.compoundId} compound={compound} />)}</div></div>
                              <div><span>{t("Products")}</span><div className="tag-row compact">{reaction.products.map((compound) => <CompoundTag key={compound.compoundId} compound={compound} />)}</div></div>
                            </div>
                            <ReactionAtomMap rheaId={reaction.rheaId} reactionId={reaction.reactionId} />
                          </article>
                        ))}
                      </div>
                    ) : <p className="muted-copy">{t("No reaction records available.")}</p>}
                  </section>

                  {/* 3. 序列 — canonical first, then one block per isoform */}
                  <section className="enzyme-module" data-module="sequence" id="enzyme-module-sequence">
                    <div className="section-title-row">
                      <h3>{t("Sequence")}</h3>
                    </div>

                    {!canonicalSequence && isoforms.length === 0 && <p className="muted-copy">{t("No amino acid sequence available.")}</p>}

                    {canonicalSequence && (
                      <div className="detail-card enzyme-sequence-block">
                        <div className="enzyme-sequence-head">
                          <strong>{t("Canonical")}</strong>
                          {canonicalIsoform?.isoformId && <span className="enzyme-sequence-badge is-id">Isoform {canonicalIsoform.isoformId}</span>}
                          <button className="small-text-button" type="button" onClick={(event) => void handleCopySequence(canonicalSequence, event)}>{t("Copy")}</button>
                        </div>
                        <div className="amino-sequence-view" aria-label={t("Canonical amino acid sequence")}>
                          {sequenceRows.map(row => <SequenceLine key={row.start} row={row} />)}
                        </div>
                      </div>
                    )}

                    {variantIsoforms.map((isoform, index) => {
                      const isoformRows = isoform.sequence ? formatSequenceRows(isoform.sequence) : []
                      const lengthDelta = isoform.isoformLength != null && canonicalLengthValue != null ? isoform.isoformLength - canonicalLengthValue : null
                      const massDeltaValue = (() => {
                        const isoformMass = parseMass(isoform.isoformMass)
                        return isoformMass != null && canonicalMassValue != null ? isoformMass - canonicalMassValue : null
                      })()
                      const lengthDeltaLabel = lengthDelta === null ? null : formatDelta(lengthDelta, 'aa', 0)
                      const massDeltaLabel = massDeltaValue === null ? null : formatDelta(massDeltaValue, 'Da', 0)
                      const label = isoform.isoformId || `Isoform ${index + 1}`
                      return (
                        <div key={`${label}:${index}`} className="detail-card enzyme-sequence-block enzyme-isoform-block">
                          <div className="enzyme-sequence-head">
                            <strong>Isoform {label}</strong>
                            {/* 变体自己的分。全库只有 30 条真变体有 —— 其余是 null，不渲染。
                                canonical 块上不重复显示，那里的分就是酶级那个。 */}
                            {isoform.deepSolnetScore != null && (
                              <span className="enzyme-sequence-badge" title={t("DeepSolNet model reference score — not a solubility label")}>{t('DeepSolNet prediction score')} {isoform.deepSolnetScore.toFixed(3)}</span>
                            )}
                            {isoform.isoformLength != null && <span className="enzyme-sequence-badge">{isoform.isoformLength} aa</span>}
                            {isoform.isoformMass && <span className="enzyme-sequence-badge">{Number(parseMass(isoform.isoformMass) || 0).toLocaleString()} Da</span>}
                            <span className={`enzyme-isoform-delta ${lengthDelta === null || lengthDelta === 0 ? 'is-same' : lengthDelta > 0 ? 'is-up' : 'is-down'}`}>
                              {lengthDeltaLabel || t('No length difference')}
                            </span>
                            {massDeltaLabel && (
                              <span className={`enzyme-isoform-delta ${massDeltaValue && massDeltaValue > 0 ? 'is-up' : 'is-down'}`}>{massDeltaLabel}</span>
                            )}
                            {isoform.sequence && <button className="small-text-button" type="button" onClick={(event) => void handleCopySequence(isoform.sequence || '', event)}>{t("Copy")}</button>}
                          </div>
                          {isoformRows.length > 0 ? (
                            <div className="amino-sequence-view" aria-label={t('Isoform {label} amino acid sequence', { label })}>
                              {isoformRows.map(row => <SequenceLine key={row.start} row={row} />)}
                            </div>
                          ) : <p className="muted-copy">{t("No sequence recorded for this isoform.")}</p>}
                        </div>
                      )
                    })}
                  </section>

                  {/* 4. 生物过程 — the GO table has no aspect column, and in this
                      dataset every term is a biological process, so the module
                      renders `goTerms` as-is. */}
                  <section className="enzyme-module" data-module="process" id="enzyme-module-process">
                    <div className="section-title-row"><h3>{t("Biological Process")}</h3></div>
                    {detail.goTerms.length > 0 ? (
                      <div className="enzyme-xref-table is-two-col">
                        <div className="enzyme-xref-head"><span>{t("GO ID")}</span><span>{t("Biological process")}</span></div>
                        <div className="enzyme-xref-body">
                          {detail.goTerms.map((term, index) => (
                            <div key={`${term.goId || 'go'}:${index}`} className="enzyme-xref-row">
                              <span className="enzyme-xref-acc">
                                {term.goUrl ? <a href={term.goUrl} target="_blank" rel="noreferrer">{term.goId || 'GO'} <ExternalLink size={12} /></a> : (term.goId || '—')}
                              </span>
                              <span className="enzyme-xref-term">{term.goTerm || '—'}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : <p className="muted-copy">{t("No biological process annotations available.")}</p>}
                  </section>

                  {/* 5. 相关序列编号及链接 — nucleotide paired with its protein */}
                  <section className="enzyme-module" data-module="xref" id="enzyme-module-xref">
                    <div className="section-title-row"><h3>{t("Cross-references")}</h3></div>
                    {sequenceXrefRows.length > 0 ? (
                      <div className="enzyme-xref-table is-seq-pairs">
                        <div className="enzyme-xref-head"><span>{t("Nucleotide sequence")}</span><span>{t("Protein sequence")}</span><span>{t("Molecule type")}</span></div>
                        <div className="enzyme-xref-body">
                          {sequenceXrefRows.map((row) => (
                            <div key={row.key} className="enzyme-xref-row">
                              <SequenceXrefCellView cell={row.nucleotide} />
                              <SequenceXrefCellView cell={row.protein} />
                              <span className="enzyme-xref-molecule">{row.moleculeType ? row.moleculeType.replace(/_/g, ' ') : '—'}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : <p className="muted-copy">{t("No sequence links available.")}</p>}
                  </section>

                  {/* 6. 参考文献 */}
                  <section className="enzyme-module" data-module="references" id="enzyme-module-references">
                    <div className="section-title-row"><h3>{t("References")} ({detail.evidence.length})</h3></div>
                    <div className="detail-reference-list">
                      {detail.evidence.length > 0 ? detail.evidence.map((item, index) => {
                        const citation = [item.journal, item.volume, item.pages, item.publicationYear].filter(Boolean).join(' · ')
                        // `url` usually duplicates the PubMed/DOI link — only show it when it is neither.
                        const pubmedUrl = item.pubmedId ? `https://pubmed.ncbi.nlm.nih.gov/${item.pubmedId}/` : null
                        const doiUrl = item.doi ? `https://doi.org/${item.doi}` : null
                        const extraUrl = item.url && item.url !== pubmedUrl && item.url !== doiUrl ? item.url : null
                        // The title is the primary jump target; the buttons stay as explicit labels.
                        const titleUrl = referenceUrl(item)
                        const title = item.title || item.sourceDescription || 'Untitled evidence record'
                        const authors = item.authors ? formatReferenceAuthors(item.authors) : null
                        const reviewLabel = displayValue(item.reviewStatus && t(reviewStatusLabel(item.reviewStatus)), '')
                        return (
                          <div key={`${item.doi || item.pubmedId || index}`} className="reference-row enzyme-reference-row">
                            <div className="enzyme-reference-main">
                              {titleUrl
                                ? <a className="enzyme-reference-title is-link" href={titleUrl} target="_blank" rel="noreferrer">{title} <ExternalLink size={11} /></a>
                                : <strong className="enzyme-reference-title">{title}</strong>}
                              {authors && <p className="enzyme-reference-authors" title={authors.truncated ? item.authors || undefined : undefined}>{authors.text}</p>}
                              {citation && <p className="enzyme-reference-citation">{citation}</p>}
                              <div className="enzyme-reference-tags">
                                {item.referenceType && <span className="enzyme-reference-tag">{item.referenceType}</span>}
                                {item.positions && <span className="enzyme-reference-tag is-position">{item.positions}</span>}
                                {reviewLabel && <span className="enzyme-reference-tag is-review">{reviewLabel}</span>}
                              </div>
                            </div>
                            <div className="reference-links">
                              {extraUrl && <a href={extraUrl} target="_blank" rel="noreferrer">{t("Source")}</a>}
                              {doiUrl && <a href={doiUrl} target="_blank" rel="noreferrer">DOI</a>}
                              {pubmedUrl && <a href={pubmedUrl} target="_blank" rel="noreferrer">PubMed</a>}
                            </div>
                          </div>
                        )
                      }) : <p className="muted-copy">{t("No evidence links available.")}</p>}
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {copyNotice && (
        <div key={copyNotice.key} className={`enzyme-copy-toast ${copyNotice.failed ? 'is-error' : ''}`} role={copyNotice.failed ? 'alert' : 'status'} style={{ left: copyNotice.x, top: copyNotice.y }}>
          {t(copyNotice.failed ? 'Copy failed' : 'Copied successfully')}
        </div>
      )}
    </div>
  )
}

type SequenceRow = {
  start: number
  chunks: string[]
}

function homeEnzymeToEntity(edge: HomeGraphEdge, enzymeId: string, sourceName: string, targetName: string): Entity {
  const card = edge.card

  return {
    id: enzymeId,
    kind: 'enzyme',
    name: card?.primaryName || edge.label || enzymeId,
    subtitle: [card?.uniprotId || card?.databaseCode || enzymeId, card?.ecNumber].filter(Boolean).join(' · '),
    description: card?.reactionEquation || `${sourceName} -> ${targetName}`,
    tags: [card?.sourceType || edge.sourceType, card?.reviewStatus || edge.reviewStatus].filter(Boolean) as string[],
    species: card?.organismName || undefined,
    fields: [
      entityField('UniProt', card?.uniprotId),
      entityField('EC number', card?.ecNumber),
      entityField('Organism', card?.organismName),
      entityField('Gene name', card?.geneName),
      entityField('Reaction', card?.reactionId || edge.reactionId),
      entityField('Direction', card?.reactionDirection || edge.direction),
    ].filter(Boolean) as Array<{ label: string; value: string }>,
    related: [
      { id: edge.sourceCompoundId, name: sourceName, kind: 'compound' },
      { id: edge.targetCompoundId, name: targetName, kind: 'compound' },
    ],
  }
}

function entityField(label: string, rawValue: string | number | null | undefined) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null
  return { label, value: String(rawValue) }
}

/** Authors past this many are abbreviated — the source lists up to 230 names,
 *  which is six lines of text on a card. Records at or below it render in full. */
const REFERENCE_AUTHOR_LIMIT = 10

/** The citation line as a reader expects it: first `REFERENCE_AUTHOR_LIMIT`
 *  names, then `et al.` The source separates names with `;` (verified: no row
 *  uses a bare comma instead). */
function formatReferenceAuthors(authors: string): { text: string; truncated: boolean } {
  const names = authors.split(';').map((name) => name.trim()).filter(Boolean)
  if (names.length <= REFERENCE_AUTHOR_LIMIT) return { text: names.join('; '), truncated: false }
  return { text: `${names.slice(0, REFERENCE_AUTHOR_LIMIT).join('; ')}; et al.`, truncated: true }
}

/** Where the title links to. The DOI is the canonical article identifier, so it
 *  wins; PubMed is the fallback, and `url` (which duplicates PubMed on every
 *  row we have) the last resort. Returns null when the record carries no link. */
function referenceUrl(item: EnzymeEvidenceDetail): string | null {
  if (item.doi) return `https://doi.org/${item.doi}`
  if (item.pubmedId) return `https://pubmed.ncbi.nlm.nih.gov/${item.pubmedId}/`
  return item.url || null
}

// Keep each end position aligned with its residues even in a proportional font.
function SequenceLine({ row }: { row: SequenceRow }) {
  return (
    <div className="amino-sequence-row">
      <span>{row.start}</span>
      {row.chunks.map((chunk, index) => (
        <div key={index}>
          <span>{row.start + index * 10 + chunk.length - 1}</span>
          <code>{chunk}</code>
        </div>
      ))}
    </div>
  )
}

function formatSequenceRows(sequence: string): SequenceRow[] {
  const clean = sequence.replace(/\s+/g, '').toUpperCase()
  const rows: SequenceRow[] = []
  for (let index = 0; index < clean.length; index += 60) {
    const line = clean.slice(index, index + 60)
    const chunks = line.match(/.{1,10}/g) || []
    rows.push({ start: index + 1, chunks })
  }
  return rows
}

/** One side of a cross-reference row: the accession plus a link per database
 *  that carries it (three for INSDC, one for RefSeq). */
type SequenceXrefCell = {
  accession: string
  links: Array<{ source: string; url: string }>
}

/** A nucleotide paired with its protein — the shape of one `ID_n` row in the
 *  source workbook. Either side can be absent. */
type SequenceXrefRow = {
  key: string
  nucleotide: SequenceXrefCell | null
  protein: SequenceXrefCell | null
  moleculeType: string | null
}

/** Database order inside a cell, so the links never reshuffle between renders. */
const XREF_SOURCE_ORDER = ['EMBL', 'GenBank', 'DDBJ', 'RefSeq']

/** The source workbook keeps nucleotide and protein accessions side by side in
 *  one wide row per `ID_n` (`INSDC_Nuc_ID_3` / `INSDC_Prot_ID_3` / …). The ETL
 *  flattens that into one link row per accession and drops `n`, but it mirrors
 *  each accession's partner onto both rows — so the unordered (accession,
 *  partner) pair reconstructs the original row exactly. Verified against the
 *  whole table: no pair has ever carried two different molecule types. */
function pairSequenceLinks(links: EnzymeSequenceLink[]): SequenceXrefRow[] {
  const rows = new Map<string, SequenceXrefRow>()
  links.forEach((link) => {
    const accession = link.accession || ''
    if (!accession) return
    const category = link.category || ''
    const family = /^INSDC/i.test(category) ? 'INSDC' : 'RefSeq'
    const kind = /protein/i.test(category) ? 'protein' : 'nucleotide'
    const partner = link.relatedAccession || ''
    // Both halves of a pair must land on the same key, so normalise the order.
    const key = `${family}|${[accession, partner].sort().join('~')}`
    const row = rows.get(key) || { key, nucleotide: null, protein: null, moleculeType: null }
    rows.set(key, row)
    // Molecule type only rides along as the category's "(mRNA)" suffix, and only
    // INSDC rows have one — RefSeq rows legitimately leave it blank.
    const molecule = category.match(/\(([^)]+)\)\s*$/)?.[1]
    if (molecule) row.moleculeType = molecule
    const cell = row[kind] || { accession, links: [] }
    row[kind] = cell
    if (link.url && !cell.links.some((entry) => entry.url === link.url)) {
      const named = category.match(/\b(EMBL|GenBank|DDBJ)\b/)
      cell.links.push({ source: named ? named[1] : family, url: link.url })
    }
  })
  const ordered = Array.from(rows.values())
  ordered.forEach((row) => {
    for (const cell of [row.nucleotide, row.protein]) {
      cell?.links.sort((a, b) => XREF_SOURCE_ORDER.indexOf(a.source) - XREF_SOURCE_ORDER.indexOf(b.source))
    }
  })
  return ordered
}

/** Rhea draws the atom map for a reaction; we never compute one ourselves, so
 *  the image is fetched through the backend proxy. The proxy figures out which
 *  of the reaction's four Rhea ids actually carries a drawing and answers 404
 *  when none does (polymer reactions have no structure diagram at all). */
/** A substrate/product chip. Every compound in the table carries a ChEBI id, so
 *  these link out; the plain span is only for a row that somehow has neither.
 *  `chebiUrl` is used verbatim — ChEBI does not accept the colon percent-encoded
 *  (`/chebi/CHEBI%3A57310` is a 404), so it must not be passed through `encodeURIComponent`. */
function CompoundTag({ compound }: { compound: HomeGraphCompound }) {
  const t = useT()
  if (!compound.chebiUrl && !compound.chebiId) return <span className="tag">{compound.name}</span>
  const href = compound.chebiUrl || `https://www.ebi.ac.uk/chebi/searchId.do?chebiId=${compound.chebiId}`
  return (
    <a className="tag is-chebi" href={href} target="_blank" rel="noreferrer" title={t('Open {name} in ChEBI', { name: compound.chebiId || compound.name })}>
      {compound.name}
      <ExternalLink size={9} />
    </a>
  )
}

function reactionAtomMapUrl(rheaId: string) {
  return `/api/v1/assets/reactions/${encodeURIComponent(rheaId)}/atom-map.svg`
}

/** The atom-mapped reaction drawing, with the attribution Rhea's CC BY 4.0
 *  licence requires. A reaction without a drawing drops the panel entirely
 *  rather than leaving a broken image in the card. */
function ReactionAtomMap({ rheaId, reactionId }: { rheaId?: string | null; reactionId: string }) {
  const t = useT()
  const { lang } = useLang()
  const [failed, setFailed] = useState(false)
  if (!rheaId || failed) return null
  return (
    <div className="atom-map-wrap">
      <div className="atom-map-head">
        <span>{t("Atom map")}</span>
      </div>
      <img
        className="atom-map"
        src={reactionAtomMapUrl(rheaId)}
        alt={t('Atom-mapped structure of {id}', { id: reactionId })}
        loading="lazy"
        onError={() => setFailed(true)}
      />
      <p className="atom-map-credit">
        {lang === 'zh' ? (
          <>结构和原子编号来自 <a href="https://www.rhea-db.org" target="_blank" rel="noreferrer">Rhea</a>（CC BY 4.0，SIB Swiss Institute of Bioinformatics）。</>
        ) : (
          <>Structure and atom numbering from <a href="https://www.rhea-db.org" target="_blank" rel="noreferrer">Rhea</a> (CC BY 4.0, SIB Swiss Institute of Bioinformatics).</>
        )}
      </p>
    </div>
  )
}

/** One cell of the cross-reference table: the accession with a link per database
 *  holding it. A missing side renders as an em dash instead of collapsing the
 *  row, so the pairing stays legible (a genomic segment with no protein partner
 *  is a real shape in this dataset, not a gap to hide). */
function SequenceXrefCellView({ cell }: { cell: SequenceXrefCell | null }) {
  if (!cell) return <span className="enzyme-xref-none">—</span>
  return (
    <span className="enzyme-xref-cell">
      <span className="enzyme-xref-acc">{cell.accession}</span>
      {cell.links.length > 0 && (
        <span className="enzyme-xref-sources">
          {cell.links.map((link) => (
            <a key={link.url} href={link.url} target="_blank" rel="noreferrer" title={`${link.source}: ${cell.accession}`}>
              {link.source} <ExternalLink size={11} />
            </a>
          ))}
        </span>
      )}
    </span>
  )
}

const HOME_SCOPE_MARGIN_X = 5
const HOME_SCOPE_MARGIN_Y = 7
// Separation target (world units) for a modest-size scope so neighbouring node
// labels do not collide after the graph is fitted into the viewport
// (~7.5 px each on a full-width stage, close to one node label height).
// Dense blast/enzyme scopes physically cannot hold this gap for every pair
// inside one frame, so relaxScopeNodeSpacing tapers it down with node count
// (see scopeMinGapFor) rather than failing.
const HOME_SCOPE_MIN_NODE_GAP = 15

/** Pick a reachable inter-node gap for a scope of `nodeCount` compounds.
 *
 * Keeping every pair at the full base gap needs area ~ n·gap²/2 inside a fixed
 * window; past ~40 nodes that no longer fits, so we step the target down to
 * avoid the relaxation pushing most nodes against the edge (which would leave
 * border nodes on top of each other).
 */
function scopeMinGapFor(nodeCount: number): number {
  if (nodeCount <= 20) return 16
  if (nodeCount <= 36) return 14
  if (nodeCount <= 55) return 12
  if (nodeCount <= 75) return 11
  return 10
}

/** Rescale a freshly laid-out scope so its nodes fit inside the visible stage.
 *
 * The normal browse layout spreads nodes across the full (large) pan canvas,
 * which is what lets the map grow as you expand. A map-search result, though,
 * is a fixed small neighbourhood that should be readable in one frame — so we
 * re-fit it into the viewport instead of letting it sit on the wide canvas.
 * `focusId` (the searched compound, when it made it into the graph) is pinned
 * to the stage centre so the neighbourhood reads as centred on it.
 */
const PATHWAY_LAYOUT_Y = 59
const PATHWAY_LAYOUT_MIN_SPAN = 72
const PATHWAY_LAYOUT_MIN_STEP = 24
const PATHWAY_LAYOUT_MAX_BRANCH_SPAN = 64
const PATHWAY_LAYOUT_MAX_BRANCH_STEP = 24

function pathwayChainPositions(chain: string[]) {
  const ids = [...new Set(chain)]
  const positions: Record<string, Point> = {}
  if (ids.length === 0) return positions
  const step = ids.length > 1 ? Math.max(PATHWAY_LAYOUT_MIN_STEP, PATHWAY_LAYOUT_MIN_SPAN / (ids.length - 1)) : 0
  ids.forEach((id, index) => {
    positions[id] = { x: 50 + (index - (ids.length - 1) / 2) * step, y: PATHWAY_LAYOUT_Y }
  })
  return positions
}

/** Lay every returned route out left→right: compounds are assigned to the
 *  furthest step they occupy (longest path over the directed route edges), then
 *  spread evenly per layer with shared compounds sitting on one node. */
function pathwayUnionPositions(cards: HomePathwayCard[]) {
  const ids: string[] = []
  const hint = new Map<string, number>()
  cards.forEach((card) => card.compoundIds.forEach((id) => {
    if (hint.has(id)) return
    hint.set(id, ids.length)
    ids.push(id)
  }))
  const positions: Record<string, Point> = {}
  if (ids.length === 0) return positions
  const outgoing = new Map(ids.map((id) => [id, new Set<string>()]))
  const indegree = new Map(ids.map((id) => [id, 0]))
  cards.forEach((card) => {
    for (let index = 0; index + 1 < card.compoundIds.length; index += 1) {
      const from = card.compoundIds[index]
      const to = card.compoundIds[index + 1]
      if (from === to || !outgoing.has(from) || !outgoing.has(to)) continue
      const next = outgoing.get(from)!
      if (next.has(to)) continue
      next.add(to)
      indegree.set(to, (indegree.get(to) || 0) + 1)
    }
  })
  const layer = new Map(ids.map((id) => [id, 0]))
  const remaining = new Map(indegree)
  const queue = ids.filter((id) => (remaining.get(id) || 0) === 0)
  const settled = new Set<string>()
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const id = queue[cursor]
    settled.add(id)
    outgoing.get(id)!.forEach((to) => {
      layer.set(to, Math.max(layer.get(to) || 0, (layer.get(id) || 0) + 1))
      const left = (remaining.get(to) || 0) - 1
      remaining.set(to, left)
      if (left === 0) queue.push(to)
    })
  }
  ids.forEach((id) => {
    if (settled.has(id)) return
    let deepest = 0
    cards.forEach((card) => { deepest = Math.max(deepest, Math.max(card.compoundIds.indexOf(id), 0)) })
    layer.set(id, deepest)
  })
  const layerValues = [...new Set(ids.map((id) => layer.get(id) || 0))].sort((a, b) => a - b)
  const layerOrder = new Map(layerValues.map((value, index) => [value, index]))
  const rows = new Map<number, string[]>()
  ids.forEach((id) => {
    const key = layerOrder.get(layer.get(id) || 0) || 0
    const row = rows.get(key)
    if (row) row.push(id)
    else rows.set(key, [id])
  })
  const lastLayer = Math.max(layerValues.length - 1, 0)
  const layerStep = lastLayer > 0 ? Math.max(PATHWAY_LAYOUT_MIN_STEP, PATHWAY_LAYOUT_MIN_SPAN / lastLayer) : 0
  rows.forEach((row, key) => {
    row.sort((a, b) => (hint.get(a) || 0) - (hint.get(b) || 0) || a.localeCompare(b))
    const x = 50 + (key - lastLayer / 2) * layerStep
    const stepY = row.length > 1
      ? Math.min(PATHWAY_LAYOUT_MAX_BRANCH_STEP, PATHWAY_LAYOUT_MAX_BRANCH_SPAN / (row.length - 1))
      : 0
    row.forEach((id, index) => {
      positions[id] = { x, y: PATHWAY_LAYOUT_Y + (index - (row.length - 1) / 2) * stepY }
    })
  })
  return positions
}

function placeSearchCluster(global: Record<string, Point>, local: Record<string, Point>, anchors: Set<string>) {
  const ids = Object.keys(local).filter(id => global[id])
  if (!ids.length) return
  const hits = ids.filter(id => anchors.has(id))
  const centerIds = hits.length ? hits : ids
  const center = (points: Record<string, Point>) => {
    const xs = centerIds.map(id => points[id].x)
    const ys = centerIds.map(id => points[id].y)
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
  }
  const from = center(local)
  const to = center(global)
  // Preserve the result's shape, with space for names and the search bar at 150%.
  const xs = ids.map(id => local[id].x)
  const ys = ids.map(id => local[id].y)
  const scale = Math.min(1, 64 / Math.max(1, Math.max(...xs) - Math.min(...xs)),
    52 / Math.max(1, Math.max(...ys) - Math.min(...ys)))
  for (const id of ids) {
    global[id] = {
      x: to.x + (local[id].x - from.x) * scale,
      y: to.y + (local[id].y - from.y) * scale,
    }
  }
  const placed = ids.map(id => global[id])
  // Only displace background dots that collide with the inserted neighbourhood.
  const background = Object.keys(global).filter(id => !local[id])
  const free = (point: Point) => placed.every(p => Math.hypot(point.x - p.x, point.y - p.y) >= 10)
  const displaced = new Set(background.filter(id => !free(global[id])))
  for (const id of background) if (!displaced.has(id)) placed.push(global[id])
  for (const id of displaced) {
    const origin = global[id]
    for (let i = 1; ; i++) {
      const radius = 4 * Math.sqrt(i)
      const point = { x: origin.x + radius * Math.cos(i * 2.4), y: origin.y + radius * Math.sin(i * 2.4) }
      if (!free(point)) continue
      global[id] = point
      placed.push(point)
      break
    }
  }
}

function fitScopeHomePositions(positions: Record<string, Point>, focusId: string | null = null) {
  const points = Object.values(positions)
  if (points.length === 0) return positions
  const minX = Math.min(...points.map((point) => point.x))
  const maxX = Math.max(...points.map((point) => point.x))
  const minY = Math.min(...points.map((point) => point.y))
  const maxY = Math.max(...points.map((point) => point.y))
  const availW = HOME_VIEWBOX_WIDTH - HOME_SCOPE_MARGIN_X * 2
  const availH = HOME_VIEWBOX_HEIGHT - HOME_SCOPE_MARGIN_Y * 2
  const focusPoint = focusId ? positions[focusId] : null
  let scale: number
  let originX: number
  let originY: number
  if (focusPoint) {
    // Pin the focus node to the centre; guarantee every neighbour stays on screen.
    const left = Math.max(focusPoint.x - minX, 0.001)
    const right = Math.max(maxX - focusPoint.x, 0.001)
    const up = Math.max(focusPoint.y - minY, 0.001)
    const down = Math.max(maxY - focusPoint.y, 0.001)
    scale = Math.min((availW / 2) / Math.max(left, right), (availH / 2) / Math.max(up, down))
    originX = focusPoint.x
    originY = focusPoint.y
  } else {
    scale = Math.min(availW / Math.max(maxX - minX, 0.001), availH / Math.max(maxY - minY, 0.001))
    originX = (minX + maxX) / 2
    originY = (minY + maxY) / 2
  }
  const targetX = HOME_VIEWBOX_WIDTH / 2
  const targetY = HOME_VIEWBOX_HEIGHT / 2
  const next: Record<string, Point> = {}
  Object.entries(positions).forEach(([compoundId, point]) => {
    next[compoundId] = { x: targetX + (point.x - originX) * scale, y: targetY + (point.y - originY) * scale }
  })
  return relaxScopeNodeSpacing(next, focusId, scopeMinGapFor(Object.keys(next).length))
}

/** Push only the too-close neighbours apart so their labels stop overlapping.
 *
 * A pure global scale change would have to stretch every edge to separate the
 * single pair that actually collides, flinging distant nodes off-screen. This
 * instead separates pairs that sit closer than `minGap`, leaving the rest of
 * the (already well-spaced) layout untouched. The focus node — the searched
 * compound pinned to the centre — is held fixed.
 *
 * Nodes pushed past the fitted window are folded back inside *every* pass:
 * clamping mid-iteration lets border-crammed neighbours keep sliding apart
 * along the window edge instead of stacking on top of one another once the
 * relaxation ends.
 */
function relaxScopeNodeSpacing(positions: Record<string, Point>, focusId: string | null, minGap: number) {
  const ids = Object.keys(positions)
  if (ids.length < 2) return positions
  const minX = HOME_SCOPE_MARGIN_X
  const maxX = HOME_VIEWBOX_WIDTH - HOME_SCOPE_MARGIN_X
  const minY = HOME_SCOPE_MARGIN_Y
  const maxY = HOME_VIEWBOX_HEIGHT - HOME_SCOPE_MARGIN_Y
  for (let iteration = 0; iteration < 220; iteration += 1) {
    let moved = false
    for (let first = 0; first < ids.length; first += 1) {
      for (let second = first + 1; second < ids.length; second += 1) {
        const a = positions[ids[first]]
        const b = positions[ids[second]]
        if (!a || !b) continue
        let dx = b.x - a.x
        let dy = b.y - a.y
        let distance = Math.hypot(dx, dy)
        if (distance < 0.001) {
          const jitter = stableJitter(`${ids[first]}:${ids[second]}:scope`)
          dx = jitter.x || 0.1
          dy = jitter.y || 0.1
          distance = Math.hypot(dx, dy)
        }
        if (distance >= minGap) continue
        const push = (minGap - distance) / 2
        const unitX = dx / distance
        const unitY = dy / distance
        if (ids[first] !== focusId) {
          a.x -= unitX * push
          a.y -= unitY * push
        }
        if (ids[second] !== focusId) {
          b.x += unitX * push
          b.y += unitY * push
        }
        moved = true
      }
    }
    if (!moved) break
    // Keep the whole neighbourhood inside the fitted window as it breathes.
    ids.forEach((compoundId) => {
      if (compoundId === focusId) return
      const point = positions[compoundId]
      if (!point) return
      point.x = Math.min(Math.max(point.x, minX), maxX)
      point.y = Math.min(Math.max(point.y, minY), maxY)
    })
  }
  return positions
}

function createHomeLayout(graph: HomeGraphData | null) {
  if (!graph || graph.nodes.length === 0) return { nodes: [] as HomeGraphCompound[], positions: {} as Record<string, Point>, pairs: [] as PairEntry[] }
  const score = buildHomeDegreeScore(graph)
  const nodes = [...graph.nodes].sort((a, b) => (score.get(b.compoundId) || 0) - (score.get(a.compoundId) || 0) || a.name.localeCompare(b.name))
  const positions = createInitialHomePositions(nodes, graph)
  const visibleIds = new Set(nodes.map((node) => node.compoundId))
  return { nodes, positions, pairs: buildHomePairs(graph, visibleIds) }
}

/** One **directed** (source → target) bucket, before the two directions are folded. */
type DirectedPairBucket = {
  sourceId: string
  targetId: string
  label: string
  count: number
  /** 这一对端点上**不同的酶**个数（见 `PairEntry.enzymeCount`）。 */
  enzymeCount: number
  group: HomeGraphEdgeGroup | null
  edgeIds: string[]
  edges: HomeGraphEdge[]
  /** 载荷里的 `edgeIds`/`items` 是否完整覆盖 `count`（见 `buildHomePairs`）。 */
  complete: boolean
}

/**
 * 首页边列表：**一对化合物一条**。
 *
 * 为什么要折叠：`graph_service._build_edges_and_groups` 按**有向** pair 分组，而
 * `unknown` 同时属于两个方向白名单（`graph_service.py:17-18`），所以一条 `unknown`
 * 反应会被正反各生成一条记录、**共用同一个 `edge_id`**。前端原先按有向 key 建索引，
 * 于是同一对化合物被画成两条完全重合的线、两个标签叠在同一个坐标上 —— 实测 371 条线
 * 里 80 条是这种重复，正是首页标签互相遮挡的主因（调节点间距永远分不开同坐标的标签）。
 *
 * 仅合并几何形状。箭头由 directionIndex 根据筛选后有方向依据的记录决定。
 *
 * 计数**绝不虚增**：56/58 对 group 孪生的 `edgeIds` 集合完全相同（两侧指向同一批记录），
 * 相加会翻倍。所以只在载荷可以证明完整时求并集，否则取主导方向的原值。
 */
function buildHomePairs(graph: HomeGraphData, visibleIds: Set<string>) {
  // ---- 第一趟：按**有向** pair 分桶。取值优先级与折叠前逐条一致，所以单方向对
  // （即绝大多数）的输出逐字节不变。 ----
  const buckets = new Map<string, DirectedPairBucket>()
  const bucketFor = (sourceId: string, targetId: string) => {
    const key = pairKey(sourceId, targetId)
    const found = buckets.get(key)
    if (found) return found
    const created: DirectedPairBucket = { sourceId, targetId, label: '', count: 0, enzymeCount: 0, group: null, edgeIds: [], edges: [], complete: true }
    buckets.set(key, created)
    return created
  }
  graph.edgeGroups.forEach((group) => {
    if (!visibleIds.has(group.sourceCompoundId) || !visibleIds.has(group.targetCompoundId)) return
    const bucket = bucketFor(group.sourceCompoundId, group.targetCompoundId)
    bucket.group = group
    bucket.label = bucket.label || group.label
    bucket.count = Math.max(bucket.count, group.count)
    bucket.enzymeCount = Math.max(bucket.enzymeCount, group.enzymeCount)
    bucket.edgeIds = Array.from(new Set([...bucket.edgeIds, ...group.edgeIds]))
    // 后端 `count` = 参与分组的记录数，`edgeIds` 与之等长；`graph_service.py:180-181`
    // 只保留「edge_id 也出现在 `edges[]` 里」的那些（一个都不剩时整体回退成完整列表）。
    // 所以「长度 ≥ count」就是「载荷没被截断」的判据 —— 被截断的 group 会短，据此拒绝求并集。
    bucket.complete = bucket.complete && bucket.edgeIds.length >= group.count
  })
  graph.edges.forEach((edge) => {
    if (!visibleIds.has(edge.sourceCompoundId) || !visibleIds.has(edge.targetCompoundId)) return
    const bucket = bucketFor(edge.sourceCompoundId, edge.targetCompoundId)
    bucket.count = Math.max(bucket.count, 1)
    bucket.enzymeCount = Math.max(bucket.enzymeCount, 1)
    bucket.edgeIds = Array.from(new Set([...bucket.edgeIds, edge.edgeId]))
    bucket.edges = Array.from(new Map([...bucket.edges, edge].map((item) => [item.edgeId, item])).values())
    bucket.label = bucket.label || edge.card?.primaryName || edge.label
  })

  // ---- 第二趟：按**无向** key 折叠。一个无向对最多只有两个方向，所以「另一个方向」
  // 至多一个。 ----
  const folded = new Map<string, DirectedPairBucket[]>()
  buckets.forEach((bucket) => {
    const key = canonicalCompoundPairKey(bucket.sourceId, bucket.targetId)
    const list = folded.get(key)
    if (list) list.push(bucket)
    else folded.set(key, [bucket])
  })

  // 主导方向 = 记录数最多的那个；并列时按端点名序，保证与载荷顺序无关。
  const bucketWeight = (bucket: DirectedPairBucket) => (bucket.group ? bucket.count : Math.max(bucket.count, 1))
  const pairs: PairEntry[] = []
  folded.forEach((list, key) => {
    const ordered = [...list].sort((a, b) => bucketWeight(b) - bucketWeight(a) || a.sourceId.localeCompare(b.sourceId) || a.targetId.localeCompare(b.targetId))
    const primary = ordered[0]
    const reversed = ordered.find((bucket) => bucket.sourceId !== primary.sourceId || bucket.targetId !== primary.targetId) ?? null
    if (!reversed) {
      pairs.push({ key, sourceId: primary.sourceId, targetId: primary.targetId, label: primary.label, count: primary.count, enzymeCount: primary.enzymeCount, edgeGroupId: primary.group?.edgeGroupId ?? null, edgeGroupIds: primary.group ? [primary.group.edgeGroupId] : [], edgeIds: primary.edgeIds, edges: primary.edges, reverseSourceId: null, reverseTargetId: null })
      return
    }
    const edgeGroupIds = Array.from(new Set(ordered.map((bucket) => bucket.group?.edgeGroupId).filter((id): id is string => Boolean(id))))
    const edgeIds = Array.from(new Set(ordered.flatMap((bucket) => bucket.edgeIds)))
    const edges = Array.from(new Map(ordered.flatMap((bucket) => bucket.edges).map((edge) => [edge.edgeId, edge])).values())
    const complete = ordered.every((bucket) => bucket.complete)
    // 一条记录 = 一个 edge_id（`unknown` 的两个方向共用同一个），所以 edgeId 并集就是
    // 这对化合物的真实记录数 —— 与后端 `count` 同义。载荷被截断时并集不可知，退到
    // 主导方向的原值：宁可偏小，绝不虚增，因为地图那行字正是 `enzyme*${count}`。
    const count = complete ? edgeIds.length : Math.max(...ordered.map((bucket) => bucket.count))
    // 只有两侧 group 的 `items` 都完整时才敢用酶并集重算标签；否则保留主导方向的标签，
    // 不臆造一个载荷算不出来的数字。
    const itemsKnown = ordered.every((bucket) => bucket.group && bucket.complete && (bucket.group.items?.length ?? 0) >= bucket.group.count)
    // 地图那行 `enzyme*N` 要的是**不同的酶**数，不是记录数（见 `PairEntry.enzymeCount`）。
    // 载荷能证明完整时按 items 去重 —— 折叠的两个方向共用同一批记录，这里必须取并集；
    // 与 `count` 同一条原则：证明不了就宁可偏小，绝不虚增（退回各方向酶数的最大值）。
    const enzymeCount = itemsKnown
      ? new Set(ordered.flatMap((bucket) => (bucket.group?.items ?? []).map((item) => item.enzymeId))).size
      : Math.max(...ordered.map((bucket) => bucket.enzymeCount))
    const label = itemsKnown
      ? (() => {
          const items = ordered.flatMap((bucket) => bucket.group?.items ?? [])
          const enzymeIds = new Set(items.map((item) => item.enzymeId))
          if (enzymeIds.size > 1) return `${enzymeIds.size}×enzyme`
          const only = items.find((item) => item.enzymeId === [...enzymeIds][0])
          return only?.label || only?.enzymeId || primary.label
        })()
      : primary.label
    pairs.push({ key, sourceId: primary.sourceId, targetId: primary.targetId, label, count, enzymeCount, edgeGroupId: edgeGroupIds[0] ?? null, edgeGroupIds, edgeIds, edges, reverseSourceId: reversed.sourceId, reverseTargetId: reversed.targetId })
  })

  return pairs.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label) || a.key.localeCompare(b.key))
}

function buildHomeDegreeScore(graph: HomeGraphData) {
  const score = new Map<string, number>()
  const bump = (id: string, value = 1) => score.set(id, (score.get(id) || 0) + value)
  graph.edges.forEach((edge) => { bump(edge.sourceCompoundId); bump(edge.targetCompoundId) })
  graph.edgeGroups.forEach((group) => { bump(group.sourceCompoundId, group.count); bump(group.targetCompoundId, group.count) })
  return score
}

function pickVisibleHomeLabelIds(
  nodes: NodeCard[], positions: Record<string, Point>, nodeSize: number, font: number,
  priority: (id: string) => number,
) {
  const candidates = nodes.flatMap((node) => {
    const point = positions[node.compoundId]
    return point ? [{ node, point, priority: priority(node.compoundId) }] : []
  })
  candidates.sort((a, b) => b.priority - a.priority || b.node.degree - a.node.degree || a.node.name.localeCompare(b.node.name))
  const labels = new Set<string>()
  const occupied: Array<{ left: number; right: number; top: number; bottom: number }> = []
  let defaultLabels = 0
  for (const { node, point, priority: rank } of candidates) {
    if (rank === 0 && defaultLabels >= HOME_IMPORTANT_LABEL_COUNT) break
    const lines = wrapCompoundLabel(node.name)
    const halfWidth = Math.max(...lines.map((line) => line.length)) * font * 0.34 + 0.6
    const baseline = point.y + nodeSize + 3
    const box = { left: point.x - halfWidth, right: point.x + halfWidth, top: baseline - font, bottom: baseline + lines.length * font * 1.2 }
    const overlapsNode = candidates.some(({ node: other, point: center }) =>
      other.compoundId !== node.compoundId
      && center.x + nodeSize >= box.left && center.x - nodeSize <= box.right
      && center.y + nodeSize >= box.top && center.y - nodeSize <= box.bottom,
    )
    if (rank < 2 && (overlapsNode || occupied.some((other) =>
      box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top,
    ))) continue
    occupied.push(box)
    labels.add(node.compoundId)
    if (rank === 0) defaultLabels += 1
  }
  return labels
}

/** Seed the home map from the graph's own tree, instead of a golden-angle spiral.
 *
 * The default map paints ~120 compounds over ~164 edges, and it is a forest rather
 * than a deep hierarchy: the biggest component holds ~85 compounds (71%), the rest
 * are small islands — a 6, a 4, a 3, then pairs — the highest degree anywhere is 10,
 * and 54 compounds are degree-1 leaves. A golden-angle spiral throws that structure
 * away and leaves the force pass to rediscover it, which it does not really do: it
 * settles into whichever local minimum it drifts into.
 *
 * Seeding from the graph's own tree starts every leaf inside its parent's angular
 * sector, which is what collapses the crossings — a spoke and its siblings never
 * have to cross to reach their parent. Measured on the live page, same node set and
 * same collision target: the spiral seed leaves 1270 straight-line crossings over
 * 8137 units of edge, this one leaves 71 over 3841, and the minimum node gap comes
 * out at the requested 14.00 either way.
 *
 * The force pass still runs afterwards and nudges things, so this only has to get
 * the ORDER roughly right, not the spacing.
 *
 * Sibling order comes from degree and then from the caller's `nodes` order, never
 * from Set iteration order — that is engine-specific, and relying on it would make
 * the map differ between browsers. Verified: reloading the page reproduces every
 * coordinate exactly.
 */
function createRadialHomeSeed(
  nodes: HomeGraphCompound[],
  links: ForceLayoutLink[],
  degreeScore: Map<string, number>,
  center: Point,
): Record<string, Point> {
  const seed: Record<string, Point> = {}
  if (nodes.length === 0) return seed

  const neighbours = homeNeighbours(links)

  const rank = new Map(nodes.map((node, index) => [node.compoundId, index]))
  const compare = (a: string, b: string) =>
    (degreeScore.get(b) || 0) - (degreeScore.get(a) || 0) || (rank.get(a) || 0) - (rank.get(b) || 0)

  // `nodes` arrives sorted by degree desc, so index 0 is the busiest compound and
  // sits in the biggest component — the one worth giving the middle to. Rooting the
  // tree anywhere else would fan the map out around a leaf.
  const rootId = nodes[0]?.compoundId
  if (!rootId) return seed

  const depth = new Map<string, number>([[rootId, 0]])
  const children = new Map<string, string[]>()
  const queue: string[] = [rootId]
  while (queue.length > 0) {
    const current = queue.shift() as string
    const kids: string[] = []
    const adjacent = neighbours.get(current)
    if (adjacent) {
      const ordered = [...adjacent].sort(compare)
      ordered.forEach((neighbour) => {
        if (depth.has(neighbour)) return
        depth.set(neighbour, (depth.get(current) || 0) + 1)
        kids.push(neighbour)
        queue.push(neighbour)
      })
    }
    children.set(current, kids)
  }

  // Compounds the BFS never reached — the map is a forest, and the root's tree holds
  // ~85 of the ~120 compounds — still need a slot. Hanging them off the root puts them
  // on its ring in sectors of their own instead of stacking on the centre point.
  const orphans = nodes.map((node) => node.compoundId).filter((id) => !depth.has(id))
  if (orphans.length > 0) {
    orphans.forEach((id) => {
      depth.set(id, 1)
      children.set(id, [])
    })
    children.set(rootId, [...(children.get(rootId) || []), ...orphans])
  }

  // Weight each node by the size of its subtree, so a hub's sector is as wide as
  // the fan it has to hold and thin branches are not squeezed into slivers.
  const weight = new Map<string, number>()
  const weigh = (id: string): number => {
    const cached = weight.get(id)
    if (cached !== undefined) return cached
    const kids = children.get(id) || []
    const size = 1 + kids.reduce((sum, kid) => sum + weigh(kid), 0)
    weight.set(id, size)
    return size
  }
  weigh(rootId)

  const angle = new Map<string, number>()
  const place = (id: string, from: number, to: number) => {
    const kids = children.get(id) || []
    if (kids.length === 0) return
    const inner = Math.max(weigh(id) - 1, 1)
    let cursor = from
    kids.forEach((kid) => {
      const share = ((to - from) * weigh(kid)) / inner
      angle.set(kid, cursor + share / 2)
      place(kid, cursor, cursor + share)
      cursor += share
    })
  }
  place(rootId, 0, Math.PI * 2)

  // Push each layer far enough out to hold its own population, and keep the radii
  // strictly increasing so a child never lands inside its parent.
  const layers = new Map<number, string[]>()
  depth.forEach((level, id) => {
    if (!layers.has(level)) layers.set(level, [])
    layers.get(level)?.push(id)
  })
  const radius = new Map<string, number>([[rootId, 0]])
  let previousRadius = 0
  const levels = [...layers.keys()].sort((a, b) => a - b)
  levels.forEach((level) => {
    if (level === 0) return
    const ids = layers.get(level) || []
    previousRadius = Math.max(previousRadius + 14, (ids.length * 9) / (2 * Math.PI))
    ids.forEach((id) => radius.set(id, previousRadius))
  })

  // Rescale to the same extent the spiral seed covered, so the force pass sees the
  // inter-node distances its constants were tuned for.
  const raw = nodes.map((node) => {
    const r = radius.get(node.compoundId) || 0
    const a = angle.get(node.compoundId) || 0
    return { id: node.compoundId, x: Math.cos(a) * r, y: Math.sin(a) * r }
  })
  const xs = raw.map((point) => point.x)
  const ys = raw.map((point) => point.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const scale = 100 / Math.max(maxX - minX, maxY - minY, 1)
  const midX = (minX + maxX) / 2
  const midY = (minY + maxY) / 2
  raw.forEach((point) => {
    seed[point.id] = { x: center.x + (point.x - midX) * scale, y: center.y + (point.y - midY) * scale }
  })
  return seed
}

function createInitialHomePositions(nodes: HomeGraphCompound[], graph: HomeGraphData) {
  const positions: Record<string, Point> = {}
  const velocities: Record<string, Point> = {}
  const center = { x: 50, y: 58 }
  const visibleIds = new Set(nodes.map((node) => node.compoundId))
  const links = buildForceLayoutLinks(graph, visibleIds)
  const degreeScore = buildHomeDegreeScore(graph)
  const seed = createRadialHomeSeed(nodes, links, degreeScore, center)

  nodes.forEach((node) => {
    positions[node.compoundId] = seed[node.compoundId] || { x: center.x, y: center.y }
    velocities[node.compoundId] = { x: 0, y: 0 }
  })

  /* The repulsion term dominates this pass: it is evaluated for every pair, which at
     730 compounds is 266k pairs x 520 iterations — 15.3s measured, three quarters of
     the whole layout.

     The force law is deliberately left alone here. What made it slow was reaching
     every field through the string-keyed maps on every pair: four lookups for the two
     positions and two velocities, plus two more for the degrees. Flattening the points
     into typed arrays once, and indexing those in the inner loop, drops that per-pair
     overhead without changing a single force, so the layout stays bit-identical. */
  const activeIds: string[] = []
  nodes.forEach((node) => {
    if (!node) return
    if (!positions[node.compoundId] || !velocities[node.compoundId]) return
    activeIds.push(node.compoundId)
  })
  const activeCount = activeIds.length
  const pointX = new Float64Array(activeCount)
  const pointY = new Float64Array(activeCount)
  const velocityX = new Float64Array(activeCount)
  const velocityY = new Float64Array(activeCount)
  const activeDegree = new Float64Array(activeCount)
  activeIds.forEach((id, slot) => { activeDegree[slot] = degreeScore.get(id) || 1 })

  /* How far apart each pair is in the graph, so the collision term can grade the
     berth instead of testing one bit. The shipped berths are flat, so what the loop
     below actually consumes is the island-vs-not bit; the hop distance rides along
     as the knob for it (see HOME_HOP_BERTH). The inner loop needs this per pair, so
     it cannot be a string-keyed lookup — that would be 23M string builds at 300
     compounds. One byte per ordered pair is 90KB here and 0.5MB on the whole
     730-compound graph, and reduces the test to an integer index. Both directions
     are filled so the lookup never has to order its two slots. */
  const hopFields = buildHomeHopFields(activeIds, links)

  for (let iteration = 0; iteration < HOME_FORCE_ITERATIONS; iteration += 1) {
    const heat = 1 - iteration / HOME_FORCE_ITERATIONS
    for (let slot = 0; slot < activeCount; slot += 1) {
      const id = activeIds[slot] as string
      const point = positions[id] as Point
      const velocity = velocities[id] as Point
      pointX[slot] = point.x
      pointY[slot] = point.y
      velocityX[slot] = velocity.x
      velocityY[slot] = velocity.y
    }
    for (let first = 0; first < activeCount; first += 1) {
      const firstX = pointX[first] as number
      const firstY = pointY[first] as number
      for (let second = first + 1; second < activeCount; second += 1) {
        let dx = firstX - (pointX[second] as number)
        let dy = firstY - (pointY[second] as number)
        if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
          const jitter = stableJitter(`${activeIds[first]}:${activeIds[second]}`)
          dx = jitter.x || 0.1
          dy = jitter.y || 0.1
        }
        const distanceSq = clamp(dx * dx + dy * dy, 12, 2200)
        const distance = Math.sqrt(distanceSq)
        const force = (HOME_FORCE_REPULSION * heat) / distanceSq
        const forceX = (dx / distance) * force
        const forceY = (dy / distance) * force
        velocityX[first] += forceX
        velocityY[first] += forceY
        velocityX[second] -= forceX
        velocityY[second] -= forceY

        /* The collision term only ever fires below collisionDistance, and the degree
           bonus adds at most 2.2 on top of the base distance, so every pair further
           out than that can skip the log2 entirely — it is the same test, just
           evaluated in the cheap order. The base is floored at the old flat 21.6 so
           no pair is pushed LESS than it used to be; only the pairs the graded berth
           rates wider than that — the cross-component ones — actually change here.
           This pass only has to pre-arrange the map for the grid pass below. */
        const baseCollisionDistance = Math.max(
          HOME_FORCE_COLLISION_DISTANCE,
          homeBerthForHop(hopFields[first * activeCount + second] as number),
        )
        if (distance < baseCollisionDistance + 2.2) {
          const collisionDistance = baseCollisionDistance + Math.min(2.2, Math.log2((activeDegree[first] as number) + (activeDegree[second] as number) + 1) * 0.28)
          if (distance < collisionDistance) {
            const collisionForce = (collisionDistance - distance) * HOME_FORCE_COLLISION_STRENGTH * (0.45 + heat)
            const collisionX = (dx / distance) * collisionForce
            const collisionY = (dy / distance) * collisionForce
            velocityX[first] += collisionX
            velocityY[first] += collisionY
            velocityX[second] -= collisionX
            velocityY[second] -= collisionY
          }
        }
      }
    }
    activeIds.forEach((id, slot) => {
      const velocity = velocities[id]
      if (!velocity) return
      velocity.x = velocityX[slot] as number
      velocity.y = velocityY[slot] as number
    })

    links.forEach((link) => {
      const sourcePoint = positions[link.sourceId]
      const targetPoint = positions[link.targetId]
      const sourceVelocity = velocities[link.sourceId]
      const targetVelocity = velocities[link.targetId]
      if (!sourcePoint || !targetPoint || !sourceVelocity || !targetVelocity) return
      const dx = targetPoint.x - sourcePoint.x
      const dy = targetPoint.y - sourcePoint.y
      const distance = Math.max(Math.hypot(dx, dy), 0.001)
      const sourceDegree = degreeScore.get(link.sourceId) || 1
      const targetDegree = degreeScore.get(link.targetId) || 1
      const degreeBoost = Math.min(7, Math.log2(sourceDegree + targetDegree + 1))
      const targetDistance = HOME_FORCE_LINK_DISTANCE + degreeBoost
      const force = (distance - targetDistance) * HOME_FORCE_LINK_STRENGTH * Math.min(2.2, Math.sqrt(link.weight))
      const forceX = (dx / distance) * force
      const forceY = (dy / distance) * force
      sourceVelocity.x += forceX
      sourceVelocity.y += forceY
      targetVelocity.x -= forceX
      targetVelocity.y -= forceY
    })

    nodes.forEach((node) => {
      const point = positions[node.compoundId]
      const velocity = velocities[node.compoundId]
      if (!point || !velocity) return
      velocity.x += (center.x - point.x) * HOME_FORCE_CENTERING
      velocity.y += (center.y - point.y) * HOME_FORCE_CENTERING
      velocity.x *= HOME_FORCE_DAMPING
      velocity.y *= HOME_FORCE_DAMPING
      point.x += velocity.x
      point.y += velocity.y
    })
  }

  return relaxHomePositionCollisions(normalizeHomePositions(positions), links)
}

function buildForceLayoutLinks(graph: HomeGraphData, visibleIds: Set<string>): ForceLayoutLink[] {
  const links = new Map<string, ForceLayoutLink>()
  const add = (sourceId: string, targetId: string, weight: number) => {
    if (sourceId === targetId || !visibleIds.has(sourceId) || !visibleIds.has(targetId)) return
    const key = canonicalCompoundPairKey(sourceId, targetId)
    const current = links.get(key)
    if (current) {
      current.weight += weight
      return
    }
    links.set(key, { sourceId, targetId, weight })
  }

  graph.edgeGroups.forEach((group) => add(group.sourceCompoundId, group.targetCompoundId, Math.max(1, group.count)))
  graph.edges.forEach((edge) => add(edge.sourceCompoundId, edge.targetCompoundId, 1))
  return [...links.values()]
}

/** Shortest-path hop count between every pair of the given compounds, capped.
 *
 * Returns a flat `n * n` byte per ordered pair: 1..3 for compounds that are that
 * many hops apart, and `HOME_HOP_SENTINEL` for compounds in different connected
 * components (and for a compound against itself). This is what lets the berth know
 * the difference between "inside the big component" and "on another island
 * entirely" — a distinction a plain has-an-edge test cannot make, and the one the
 * shipped berths are set on. The exact hop count is not used by the shipped
 * settings; it is kept because it is what those settings were tuned against.
 *
 * One BFS per compound is O(n * (n + m)) — about 265k steps at 300 compounds and
 * 1.6M at 730, against a layout that costs seconds — and it is fully deterministic,
 * unlike anything derived from Map iteration order. */
function buildHomeHopFields(ids: string[], links: ForceLayoutLink[]): Uint8Array {
  const count = ids.length
  const slotOfId = new Map<string, number>()
  ids.forEach((id, slot) => slotOfId.set(id, slot))
  const adjacency: number[][] = ids.map(() => [])
  links.forEach((link) => {
    const sourceSlot = slotOfId.get(link.sourceId)
    const targetSlot = slotOfId.get(link.targetId)
    if (sourceSlot === undefined || targetSlot === undefined || sourceSlot === targetSlot) return
    adjacency[sourceSlot]?.push(targetSlot)
    adjacency[targetSlot]?.push(sourceSlot)
  })

  const cappedHop = HOME_HOP_BERTH.length - 1
  const fields = new Uint8Array(count * count).fill(HOME_HOP_SENTINEL)
  const hop = new Int16Array(count)
  const queue = new Int32Array(count)
  for (let source = 0; source < count; source += 1) {
    hop.fill(-1)
    hop[source] = 0
    queue[0] = source
    let head = 0
    let tail = 1
    while (head < tail) {
      const current = queue[head] as number
      head += 1
      const nextHop = (hop[current] as number) + 1
      // Past the cap nothing further out can change a berth, so stop expanding.
      if (nextHop > cappedHop) continue
      const neighbours = adjacency[current] as number[]
      for (let index = 0; index < neighbours.length; index += 1) {
        const neighbour = neighbours[index] as number
        if (hop[neighbour] !== -1) continue
        hop[neighbour] = nextHop
        fields[source * count + neighbour] = nextHop
        fields[neighbour * count + source] = nextHop
        queue[tail] = neighbour
        tail += 1
      }
    }
  }
  return fields
}

/** The minimum berth for a pair, given their hop field entry. */
function homeBerthForHop(hop: number) {
  if (hop === HOME_HOP_SENTINEL) return HOME_HOP_CROSS_COMPONENT
  return HOME_HOP_BERTH[Math.min(hop, HOME_HOP_BERTH.length - 1)] as number
}

function normalizeHomePositions(positions: Record<string, Point>) {
  const points = Object.values(positions)
  if (points.length === 0) return positions
  const minX = Math.min(...points.map((point) => point.x))
  const maxX = Math.max(...points.map((point) => point.x))
  const minY = Math.min(...points.map((point) => point.y))
  const maxY = Math.max(...points.map((point) => point.y))
  const width = Math.max(maxX - minX, 1)
  const height = Math.max(maxY - minY, 1)
  const box = homeLayoutBoxFor(points.length)
  const scaleX = ((box.width - HOME_LAYOUT_MARGIN * 2) / width) * 0.96
  const scaleY = ((box.height - HOME_LAYOUT_MARGIN * 2) / height) * 0.96
  const sourceCenter = { x: minX + width / 2, y: minY + height / 2 }
  const targetCenter = { x: HOME_VIEWBOX_WIDTH / 2, y: HOME_VIEWBOX_HEIGHT / 2 }
  const normalized: Record<string, Point> = {}
  Object.entries(positions).forEach(([compoundId, point]) => {
    normalized[compoundId] = {
      x: clamp(targetCenter.x + (point.x - sourceCenter.x) * scaleX, box.minX + HOME_LAYOUT_MARGIN, box.maxX - HOME_LAYOUT_MARGIN),
      y: clamp(targetCenter.y + (point.y - sourceCenter.y) * scaleY, box.minY + HOME_LAYOUT_MARGIN, box.maxY - HOME_LAYOUT_MARGIN),
    }
  })
  return normalized
}

function relaxHomePositionCollisions(positions: Record<string, Point>, links: ForceLayoutLink[]) {
  const next = Object.fromEntries(Object.entries(positions).map(([compoundId, point]) => [compoundId, { ...point }])) as Record<string, Point>
  const entries = Object.entries(next)
  const count = entries.length
  const gap = HOME_FINAL_COLLISION_DISTANCE
  /* The grid has one cell size but several thresholds, so the cell has to be sized
     by the widest of them: the 3x3 sweep only guarantees finding every pair closer
     than a cell. Sizing by the widest berth costs a few more candidates per cell
     and keeps the "no pair closer than its own berth is ever skipped" guarantee. */
  const cellSize = Math.max(gap, HOME_HOP_CROSS_COMPONENT)
  const entryIds = entries.map(([compoundId]) => compoundId)
  const hopFields = buildHomeHopFields(entryIds, links)
  const box = homeLayoutBoxFor(count)
  const minX = box.minX + HOME_LAYOUT_MARGIN
  const maxX = box.maxX - HOME_LAYOUT_MARGIN
  const minY = box.minY + HOME_LAYOUT_MARGIN
  const maxY = box.maxY - HOME_LAYOUT_MARGIN

  /* A pair only pushes when it is closer than `gap`, so the pass never has to look
     at all n(n-1)/2 pairs — bucketing the points into a grid of `gap`-sized cells
     and visiting just the 3x3 block around each point finds every such pair
     (anything within `gap` shares a cell or touches a neighbouring one). That turns
     each iteration from O(n^2) into about O(n), and no pair closer than `gap` is
     ever skipped. At 730 compounds this was 5.5s of a 20.8s layout.

     Pairs are still visited in ascending order, so the pass settles on the same
     arrangement — at 120 compounds the crossings, minimum gap and total edge length
     all come out identical. The coordinates are not bit-identical (max ~0.2 of a
     256-unit box): the grid is a snapshot of the iteration's start, so a pair that
     only closes mid-iteration has its correction deferred by one round. Both reach
     a 14.00 gap, which is the fixed point that matters. */
  const buckets = new Map<number, number[]>()
  // Cell coordinates stay inside the clamped box, so a fixed stride key is enough
  // and avoids building a string per lookup (2.7M of them at 730 compounds).
  const STRIDE = 4096
  const OFFSET = 1024
  const cellKey = (cx: number, cy: number) => (cx + OFFSET) * STRIDE + (cy + OFFSET)
  const cellOf = (value: number) => Math.floor(value / cellSize)

  for (let iteration = 0; iteration < HOME_FINAL_COLLISION_ITERATIONS; iteration += 1) {
    let moved = false
    const heat = 1 - iteration / HOME_FINAL_COLLISION_ITERATIONS
    buckets.clear()
    for (let index = 0; index < count; index += 1) {
      const point = entries[index]?.[1]
      if (!point) continue
      const key = cellKey(cellOf(point.x), cellOf(point.y))
      const bucket = buckets.get(key)
      if (bucket) bucket.push(index)
      else buckets.set(key, [index])
    }
    const candidates: number[] = []
    for (let first = 0; first < count; first += 1) {
      const [sourceId, source] = entries[first] || []
      if (!sourceId || !source) continue
      const cx = cellOf(source.x)
      const cy = cellOf(source.y)
      candidates.length = 0
      for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
        for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
          const bucket = buckets.get(cellKey(cx + offsetX, cy + offsetY))
          if (!bucket) continue
          for (let index = 0; index < bucket.length; index += 1) {
            const candidate = bucket[index]
            if (candidate !== undefined && candidate > first) candidates.push(candidate)
          }
        }
      }
      // Buckets are each ascending but the 3x3 sweep is not, and the original pass
      // worked strictly in ascending `second` order. Restoring that order is what
      // keeps this a refactor rather than a behaviour change.
      candidates.sort((left, right) => left - right)
      for (let index = 0; index < candidates.length; index += 1) {
        const second = candidates[index]
        if (second === undefined) continue
        const [targetId, target] = entries[second] || []
        if (!targetId || !target) continue
        let dx = source.x - target.x
        let dy = source.y - target.y
        let distance = Math.hypot(dx, dy)
        if (distance < 0.001) {
          const jitter = stableJitter(`${sourceId}:${targetId}:final`)
          dx = jitter.x || 0.1
          dy = jitter.y || 0.1
          distance = Math.hypot(dx, dy)
        }
        // The berth is graded by graph distance, not by has-a-line: two compounds on
        // different islands get the widest one. That separation stretches no edge,
        // but it is not free — the box is a fixed size, so the room comes out of
        // the big component. See HOME_HOP_BERTH.
        const pairGap = Math.max(gap, homeBerthForHop(hopFields[first * count + second] as number))
        if (distance >= pairGap) continue
        const shift = ((pairGap - distance) / 2) * (0.35 + heat * 0.65)
        const shiftX = (dx / distance) * shift
        const shiftY = (dy / distance) * shift
        source.x += shiftX
        source.y += shiftY
        target.x -= shiftX
        target.y -= shiftY
        moved = true
      }
    }
    entries.forEach(([, point]) => {
      point.x = clamp(point.x, minX, maxX)
      point.y = clamp(point.y, minY, maxY)
    })
    if (!moved) break
  }
  return next
}

function createHomeViewModel(graph: HomeGraphData | null, positions: Record<string, Point>, selectedPairKey: string | null, expandedEdges: HomeGraphEdge[]) {
  if (!graph) return { nodes: [] as NodeCard[], pairs: [] as PairEntry[] }
  const visibleIds = new Set(graph.nodes.map((node) => node.compoundId))
  const pairs = buildHomePairs(graph, visibleIds)
  const score = buildHomeDegreeScore(graph)
  const nodes = [...graph.nodes]
    .sort((a, b) => (score.get(b.compoundId) || 0) - (score.get(a.compoundId) || 0) || a.name.localeCompare(b.name))
    .map((node) => ({ ...node, degree: score.get(node.compoundId) || 0, x: positions[node.compoundId]?.x ?? 50, y: positions[node.compoundId]?.y ?? 50 }))
  const pairMap = new Map(pairs.map((pair) => [pair.key, pair]))
  if (selectedPairKey && expandedEdges.length > 0) {
    const selectedPair = pairMap.get(selectedPairKey)
    if (selectedPair) pairMap.set(selectedPairKey, { ...selectedPair, edges: expandedEdges, count: Math.max(expandedEdges.length, selectedPair.count) })
  }
  return { nodes, pairs: [...pairMap.values()] }
}

function SelectedEnzymeDownload({
  units,
  compoundLabel,
  zh,
  onQueueMany,
}: {
  units: Set<ExpandedEdgeGroup>
  compoundLabel: (compoundId: string) => string
  zh: boolean
  onQueueMany: (entries: Entity[]) => void
}) {
  const entities = new Map<string, Entity>()
  for (const unit of units) {
    for (const member of unit.members ?? [unit]) {
      const edge = member.representative
      const enzymeId = edge.card?.enzymeId || edge.enzymeId
      if (!entities.has(enzymeId)) {
        entities.set(
          enzymeId,
          homeEnzymeToEntity(edge, enzymeId, compoundLabel(edge.sourceCompoundId), compoundLabel(edge.targetCompoundId)),
        )
      }
    }
  }
  const addToQueue = () => {
    if (!entities.size) return
    onQueueMany([...entities.values()])
  }

  return (
    <>
      <button
        type="button"
        className="atlas-tool enzyme-batch-download"
        disabled={!entities.size}
        title={zh ? '加入待下载清单' : 'Add to download list'}
        onClick={addToQueue}
      >
        <ListPlus size={16} />
        {zh ? '批量加入清单' : 'Queue selected'} ({entities.size})
      </button>
    </>
  )
}

function groupExpandedEdgesByEnzyme(edges: HomeGraphEdge[], referenceSourceId = edges[0]?.sourceCompoundId, referenceTargetId = edges[0]?.targetCompoundId): ExpandedEdgeGroup[] {
  const groups = new Map<string, ExpandedEdgeGroup>()
  edges.forEach((edge) => {
    const enzymeId = edge.card?.enzymeId || edge.enzymeId
    const key = `${canonicalCompoundPairKey(edge.sourceCompoundId, edge.targetCompoundId)}::${enzymeId}`
    const current = groups.get(key)
    if (!current) {
      groups.set(key, {
        key,
        sourceId: referenceSourceId || edge.sourceCompoundId,
        targetId: referenceTargetId || edge.targetCompoundId,
        enzymeId,
        label: edge.card?.uniprotId || edge.card?.databaseCode || edge.enzymeId,
        directionMode: directionModeForEdges([edge], referenceSourceId, referenceTargetId),
        edges: [edge],
        edgeIds: [edge.edgeId],
        reactionIds: [edge.reactionId],
        representative: edge,
      })
      return
    }
    const nextEdges = [...current.edges, edge]
    current.edges = nextEdges
    current.edgeIds = Array.from(new Set([...current.edgeIds, edge.edgeId]))
    current.reactionIds = Array.from(new Set([...current.reactionIds, edge.reactionId]))
    current.directionMode = directionModeForEdges(nextEdges, current.sourceId, current.targetId)
    if (!current.label && (edge.card?.uniprotId || edge.card?.databaseCode || edge.enzymeId)) current.label = edge.card?.uniprotId || edge.card?.databaseCode || edge.enzymeId
  })

  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key))
}

function canonicalCompoundPairKey(sourceId: string, targetId: string) {
  return [sourceId, targetId].sort().join('::')
}

/**
 * 把每个边组里**自动注释来源**（非 Swiss-Prot）的逐酶分组折成一个汇总单元。
 *
 * 为什么必须折：实测最大一组 `RHEA:32299` 挂着 **3,595 个酶**（其中 3,5xx 是 TrEMBL），
 * 而每个酶要渲染 1 张卡 + 2 条 `<path>` + 1 个 `<text>` —— 一次展开就是
 * 3,595 卡 + 7,190 path + 3,595 label。更要命的是扇形偏移
 * `((i - (n-1)/2) * 5.2, 见 SVG 侧的 offsets)`：n=3,595 时最外的线被推到
 * **±9,342 单位**外，远超 viewbox —— 所以这种规模的展开不只是慢，它本身就不可读。
 *
 * Swiss-Prot 保持逐条：它们是人工审核的那批，数量本来就少（实测最大组里 60 条），
 * 读得过来。其余来源**每个来源折一个**（不是只认 trembl）——这样以后
 * `ai_literature` 真有批量数据时会自动同样折叠，不必再改这条规则。
 *
 * 合并后单元数 = 1 + 该组里不同非 Swiss-Prot 来源的个数 + Swiss-Prot 的酶数。
 * 上面的例子里从 7,093 降到 61。
 *
 * ⚠️ 这一层是**纯渲染**的：数据层 `expandedEdgeGroups` 一行不改，仍是逐酶的真值，
 * 详情面板 / 筛选 / 下载都还拿它。所以筛选语义完全没变 —— 筛选作用在 `pairEdges`
 * 上、发生在合并之前，圈到 swiss_prot 时本来就一条 TrEMBL 边都没有，自然不产生合并卡。
 */
function mergeAutoAnnotatedUnits(groups: ExpandedEdgeGroup[]): ExpandedEdgeGroup[] {
  if (groups.length === 0) return groups

  const singles: ExpandedEdgeGroup[] = []
  const buckets = new Map<string, ExpandedEdgeGroup[]>()
  groups.forEach((group) => {
    const sourceType = group.representative.sourceType
    // 来源未知时按 Swiss-Prot 处理（逐条显示）—— 宁可多渲染，也不要因为一个
    // 空值把不同来源的酶折进同一张卡里。
    if (!sourceType || sourceType === 'swiss_prot') {
      singles.push(group)
      return
    }
    const bucket = buckets.get(sourceType)
    if (bucket) bucket.push(group)
    else buckets.set(sourceType, [group])
  })

  if (buckets.size === 0) return singles

  const merged: ExpandedEdgeGroup[] = [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sourceType, members]) => {
      const first = members[0]
      const edges = members.flatMap((member) => member.edges)
      const edgeIds = Array.from(new Set(members.flatMap((member) => member.edgeIds)))
      const reactionIds = Array.from(new Set(members.flatMap((member) => member.reactionIds)))
      return {
        key: `merged::${sourceType}::${canonicalCompoundPairKey(first.sourceId, first.targetId)}`,
        sourceId: first.sourceId,
        targetId: first.targetId,
        // 结构兼容用；合并分支不读它。
        enzymeId: first.enzymeId,
        // 成员只有 1 个时用**成员自己的 label**：用户选的是「只要有 TrEMBL 就合并」
        // （不设阈值），所以 1 个 TrEMBL 的小组也会折叠 —— 那时把酶名换成
        // 「TrEMBL ×1」等于白丢信息。外观仍是合并卡（带来源徽标）。
        label: members.length > 1 ? `${sourceLabel(sourceType)} ×${members.length}` : first.label,
        directionMode: directionModeForEdges(edges, first.sourceId, first.targetId),
        edges,
        edgeIds,
        reactionIds,
        representative: first.representative,
        merged: true,
        sourceType,
        memberCount: members.length,
        members,
      }
    })

  // 顺序确定（不随扫描顺序漂移）：Swiss-Prot 逐条沿用 groupExpandedEdgesByEnzyme
  // 已有的 label 序在前，合并单元按来源名字典序在后。
  return [...singles, ...merged]
}

// API endpoints already follow the permitted traversal, even for a reverse equation.
type Flow = ExpandedEdgeGroup['directionMode']
const flowSymbol = { forward: '→', reverse: '←', bidirectional: '↔', undirected: '?' }

const REACTION_DIRECTION_ZH: Record<string, string> = {
  forward: '正向',
  reverse: '反向',
  reversible: '可逆',
  bidirectional: '双向',
  unknown: '未知',
}

function reactionDirectionLabel(value: string, zh: boolean) {
  if (!zh) return value
  return REACTION_DIRECTION_ZH[value.trim().toLowerCase()] ?? value
}

function flowMode(forward: boolean, reverse: boolean): Flow {
  return forward ? (reverse ? 'bidirectional' : 'forward') : reverse ? 'reverse' : 'undirected'
}

function directionModeForEdges(edges: HomeGraphEdge[], sourceId = edges[0]?.sourceCompoundId, targetId = edges[0]?.targetCompoundId): Flow {
  let forward = false
  let reverse = false
  for (const edge of edges) {
    if (edge.direction === 'reversible') return 'bidirectional'
    if (edge.direction !== 'forward' && edge.direction !== 'reverse') continue
    if (edge.sourceCompoundId === sourceId && edge.targetCompoundId === targetId) forward = true
    if (edge.sourceCompoundId === targetId && edge.targetCompoundId === sourceId) reverse = true
  }
  return flowMode(forward, reverse)
}

// A missing key means no matching edge. False means only unannotated evidence.
function directionIndex(data: HomeGraphData | null, filters?: HomeActiveFilters) {
  const index = new Map<string, boolean>()
  function add(from: string, to: string, direction: string) {
    const key = pairKey(from, to)
    const known = ['forward', 'reverse', 'reversible'].includes(direction)
    index.set(key, known || index.get(key) === true)
    if (direction === 'reversible') index.set(pairKey(to, from), true)
  }
  data?.edges.forEach(edge => {
    if (!filters || homeEdgePasses(edge, filters)) add(edge.sourceCompoundId, edge.targetCompoundId, edge.direction)
  })
  data?.edgeGroups.forEach(group => group.items?.forEach(item => {
    if (!filters || homeUnitPasses(item, filters)) add(group.sourceCompoundId, group.targetCompoundId, item.direction)
  }))
  return index
}

/** 方向箭头的图坐标放大倍数：原尺寸比节点小太多，一眼读不出方向。 */
const FLOW_MARK_SCALE = 1.3

function flowTransform(a: Point, b: Point, offset: number) {
  // The midpoint of a quadratic curve is half its control point offset.
  const angle = Math.atan2(b.y - a.y, b.x - a.x)
  const x = (a.x + b.x - Math.sin(angle) * offset) / 2
  const y = (a.y + b.y + Math.cos(angle) * offset) / 2
  return `translate(${x} ${y}) rotate(${angle * 180 / Math.PI}) scale(${FLOW_MARK_SCALE})`
}

function FlowMark({ source, target, offset, mode }: { source: Point; target: Point; offset: number; mode: Flow }) {
  return (
    <g className={`flow-mark ${mode}`} pointerEvents="none" data-flow-offset={offset}
      transform={flowTransform(source, target, offset)}>
      {mode === 'undirected'
        ? <circle r="0.44" fill="#091b34" stroke="#ffcd80" strokeWidth="0.18" />
        : <path fill="#fff2ca" stroke="#17253d" strokeWidth="0.1" strokeLinejoin="round"
            transform={mode === 'reverse' ? 'rotate(180)' : undefined}
            d={mode === 'bidirectional' ? 'M0.1,-0.58 L1,0 L0.1,0.58 Z M-0.1,-0.58 L-1,0 L-0.1,0.58 Z' : 'M-0.54,-0.63 L0.78,0 L-0.54,0.63 Z'} />}
    </g>
  )
}

function buildHomeSearchSuggestions(query: string, graph: HomeGraphData | null, pairs: PairEntry[], filter: HomeSearchFilter): HomeSearchSuggestion[] {
  if (!graph) return []
  const normalizedQuery = normalizeSearchText(query)
  if (!normalizedQuery) return []
  const rheaId = asRheaId(normalizedQuery)
  const suggestions: HomeSearchSuggestion[] = []
  const includeKind = (kind: EntityKind) => filter === 'all' || filter === kind
  const compoundNames = new Map(graph.nodes.map((node) => [node.compoundId, node.name]))

  if (!rheaId && includeKind('compound')) {
    graph.nodes.forEach((node) => {
      const values = [node.name, ...compoundSearchNames(node.name), node.compoundId, node.chebiId, node.formula, node.smiles]
      if (!homeValuesMatch(normalizedQuery, values)) return
      suggestions.push({
        id: `compound:${node.compoundId}`,
        kind: 'compound',
        title: node.name,
        subtitle: node.chebiId || node.compoundId,
        nodeId: node.compoundId,
      })
    })
  }

  pairs.forEach((pair) => {
    const sourceName = compoundNames.get(pair.sourceId) || pair.sourceId
    const targetName = compoundNames.get(pair.targetId) || pair.targetId
    if (includeKind('reaction')) {
      // 折进来的另一个方向的 group id 也应当搜得到（否则搜 `GROUP_B_A` 会搜不到
      // 已经合并成一条的那对化合物）。
      const pairValues = [pair.label, ...pair.edgeGroupIds, pair.sourceId, pair.targetId, sourceName, targetName]
      const representativeEdge = rheaId
        ? pair.edges.find((edge) => normalizeSearchText(edge.reactionId) === rheaId)
        : pair.edges[0]
      const edgeValues = representativeEdge
        ? [representativeEdge.reactionId, representativeEdge.card?.reactionEquation, representativeEdge.direction, representativeEdge.sourceType, representativeEdge.reviewStatus]
        : []
      if (rheaId ? representativeEdge : homeValuesMatch(normalizedQuery, [...pairValues, ...edgeValues])) {
        suggestions.push({
          id: `reaction:${pair.edgeGroupId || pair.key}`,
          kind: 'reaction',
          title: representativeEdge?.card?.reactionEquation || pair.label,
          subtitle: `${sourceName} -> ${targetName}`,
          pairKey: pair.key,
          reactionId: representativeEdge?.reactionId,
        })
      }
    }

    if (includeKind('enzyme')) {
      pair.edges.forEach((edge) => {
        const values = [
          edge.enzymeId,
          edge.label,
          edge.card?.primaryName,
          edge.card?.uniprotId,
          edge.card?.databaseCode,
          edge.card?.organismName,
          edge.card?.ecNumber,
          edge.reactionId,
          edge.card?.reactionEquation,
        ]
        if (rheaId ? normalizeSearchText(edge.reactionId) !== rheaId : !homeValuesMatch(normalizedQuery, values)) return
        suggestions.push({
          id: `enzyme:${edge.enzymeId}:${edge.edgeId}`,
          kind: 'enzyme',
          title: edge.card?.primaryName || edge.label,
          subtitle: [edge.card?.uniprotId || edge.card?.databaseCode || edge.enzymeId, `${sourceName} -> ${targetName}`].filter(Boolean).join(' · '),
          pairKey: pair.key,
          edgeId: edge.edgeId,
          enzymeId: edge.enzymeId,
          reactionId: edge.reactionId,
        })
      })
    }
  })

  const unique = new Map(suggestions.map((item) => [item.id, item]))
  return [...unique.values()]
    .sort((a, b) => searchSuggestionScore(b, normalizedQuery) - searchSuggestionScore(a, normalizedQuery) || a.title.localeCompare(b.title))
    .slice(0, 48)
}

function homeValuesMatch(normalizedQuery: string, values: Array<string | number | null | undefined>) {
  return values.some((value) => normalizeSearchText(value).includes(normalizedQuery))
}

function searchSuggestionScore(suggestion: HomeSearchSuggestion, normalizedQuery: string) {
  const title = normalizeSearchText(suggestion.title)
  const subtitle = normalizeSearchText(suggestion.subtitle)
  if (title === normalizedQuery) return 100
  if (title.startsWith(normalizedQuery)) return 80
  if (subtitle === normalizedQuery) return 70
  if (subtitle.startsWith(normalizedQuery)) return 50
  return 10
}

function findPairForEndpoints(graph: HomeGraphData, sourceId: string, targetId: string) {
  const visibleIds = new Set(graph.nodes.map((node) => node.compoundId))
  const pairs = buildHomePairs(graph, visibleIds)
  // `PairEntry.key` 已无向化，正反两向落在同一条上 —— 一次查找就够了（原来的
  // 「反向回退」现在会命中同一条，属多余）。
  return pairs.find((pair) => pair.key === canonicalCompoundPairKey(sourceId, targetId)) || null
}

function pickTargetEdge(edges: HomeGraphEdge[], target?: { edgeId?: string; enzymeId?: string; reactionId?: string }) {
  if (!target) return null
  return edges.find((edge) => target.edgeId && edge.edgeId === target.edgeId)
    || edges.find((edge) => target.enzymeId && edge.enzymeId === target.enzymeId)
    || edges.find((edge) => target.reactionId && edge.reactionId === target.reactionId)
    || null
}

function mergeHomeGraph(base: HomeGraphData | null, addition: HomeGraphData | null): HomeGraphData {
  const seed = base || { nodes: [], edges: [], edgeGroups: [] }
  if (!addition) return seed
  const nodes = new Map(seed.nodes.map((node) => [node.compoundId, node]))
  addition.nodes.forEach((node) => nodes.set(node.compoundId, { ...nodes.get(node.compoundId), ...node }))

  const edges = new Map(seed.edges.map((edge) => [edge.edgeId, edge]))
  addition.edges.forEach((edge) => edges.set(edge.edgeId, { ...edges.get(edge.edgeId), ...edge }))

  const edgeGroups = new Map(seed.edgeGroups.map((group) => [group.edgeGroupId, { ...group, edgeIds: [...group.edgeIds] }]))
  addition.edgeGroups.forEach((group) => {
    const current = edgeGroups.get(group.edgeGroupId)
    if (!current) {
      edgeGroups.set(group.edgeGroupId, { ...group, edgeIds: [...group.edgeIds] })
      return
    }
    const edgeIds = Array.from(new Set([...current.edgeIds, ...group.edgeIds]))
    edgeGroups.set(group.edgeGroupId, { ...current, ...group, edgeIds, count: Math.max(current.count, group.count, edgeIds.length) })
  })

  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    edgeGroups: [...edgeGroups.values()],
  }
}

function addExpansionPositions(current: Record<string, Point>, payload: HomeGraphData, seedId: string, direction: ExpansionDirection) {
  const next = { ...current }
  const seed = next[seedId] || averageHomePosition(next) || { x: HOME_VIEWBOX_WIDTH / 2, y: HOME_VIEWBOX_HEIGHT / 2 }
  const score = buildHomeDegreeScore(payload)
  const incomingNodes = payload.nodes
    .filter((node) => !next[node.compoundId])
    .sort((a, b) => (score.get(b.compoundId) || 0) - (score.get(a.compoundId) || 0) || a.name.localeCompare(b.name))

  const normal = expansionNormal(direction)
  const tangent = { x: -normal.y, y: normal.x }
  const laneCount = Math.min(9, Math.max(1, incomingNodes.length))

  incomingNodes.forEach((node, index) => {
    const row = Math.floor(index / laneCount)
    const rowStart = row * laneCount
    const rowItems = Math.min(laneCount, incomingNodes.length - rowStart)
    const slot = index - rowStart
    const lateral = (slot - (rowItems - 1) / 2) * 20
    const depth = 38.4 + row * 33.6 + Math.abs(slot - (rowItems - 1) / 2) * 1.76
    const jitter = stableJitter(node.compoundId)
    next[node.compoundId] = {
      x: seed.x + normal.x * depth + tangent.x * lateral + jitter.x,
      y: seed.y + normal.y * depth + tangent.y * lateral + jitter.y,
    }
  })

  return next
}

function expansionNormal(direction: ExpansionDirection): Point {
  if (direction === 'left') return { x: -1, y: 0 }
  if (direction === 'right') return { x: 1, y: 0 }
  if (direction === 'top') return { x: 0, y: -1 }
  return { x: 0, y: 1 }
}

function homeNeighbours(links: Pick<PairEntry, 'sourceId' | 'targetId'>[]) {
  const neighbours = new Map<string, Set<string>>()
  for (const { sourceId, targetId } of links) {
    if (!neighbours.has(sourceId)) neighbours.set(sourceId, new Set())
    if (!neighbours.has(targetId)) neighbours.set(targetId, new Set())
    neighbours.get(sourceId)?.add(targetId)
    neighbours.get(targetId)?.add(sourceId)
  }
  return neighbours
}

// Give each connected component one pan offset so paths, endpoints and hit bands stay aligned.
function buildMapDepths(nodes: NodeCard[], pairs: PairEntry[]) {
  const neighbours = homeNeighbours(pairs)
  const depths = new Map<string, number>()
  for (const { compoundId } of nodes) {
    if (depths.has(compoundId)) continue
    const depth = stableJitter(compoundId).x
    const pending = [compoundId]
    depths.set(compoundId, depth)
    for (const id of pending) {
      for (const next of neighbours.get(id) ?? []) {
        if (depths.has(next)) continue
        depths.set(next, depth)
        pending.push(next)
      }
    }
  }
  return depths
}

function stableJitter(value: string): Point {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  return {
    x: ((hash % 17) - 8) * 0.12,
    y: (((hash >> 5) % 17) - 8) * 0.12,
  }
}

function averageHomePosition(positions: Record<string, Point>) {
  const points = Object.values(positions)
  if (points.length === 0) return null
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  }
}

function getViewportExpansionDirection(positions: Record<string, Point>, camera: Point): ExpansionDirection | null {
  const points = Object.values(positions)
  if (points.length === 0) return null
  const minX = Math.min(...points.map((point) => point.x))
  const maxX = Math.max(...points.map((point) => point.x))
  const minY = Math.min(...points.map((point) => point.y))
  const maxY = Math.max(...points.map((point) => point.y))
  const visible = {
    left: -camera.x,
    right: HOME_VIEWBOX_WIDTH - camera.x,
    top: -camera.y,
    bottom: HOME_VIEWBOX_HEIGHT - camera.y,
  }
  const expansionPadding = 10
  const candidates: Array<{ direction: ExpansionDirection; overflow: number }> = [
    { direction: 'left', overflow: minX - visible.left },
    { direction: 'right', overflow: visible.right - maxX },
    { direction: 'top', overflow: minY - visible.top },
    { direction: 'bottom', overflow: visible.bottom - maxY },
  ]
  const winner = candidates.filter((candidate) => candidate.overflow > expansionPadding).sort((a, b) => b.overflow - a.overflow)[0]
  return winner?.direction ?? null
}

function chooseExpansionSeed(graph: HomeGraphData, positions: Record<string, Point>, direction: ExpansionDirection, attemptedKeys: Set<string> = new Set()) {
  const score = buildHomeDegreeScore(graph)
  const nodes = graph.nodes.filter((node) => positions[node.compoundId] && !attemptedKeys.has(`${direction}:${node.compoundId}`))
  const axis = direction === 'left' || direction === 'right' ? 'x' : 'y'
  const ascending = direction === 'left' || direction === 'top'
  nodes.sort((a, b) => {
    const aPoint = positions[a.compoundId]
    const bPoint = positions[b.compoundId]
    const axisDelta = ascending ? aPoint[axis] - bPoint[axis] : bPoint[axis] - aPoint[axis]
    if (Math.abs(axisDelta) > 0.001) return axisDelta
    return (score.get(b.compoundId) || 0) - (score.get(a.compoundId) || 0) || a.name.localeCompare(b.name)
  })
  return nodes[0]?.compoundId ?? null
}

function findGraphSearchMatch(query: string, graph: HomeGraphData, pairs: PairEntry[]): GraphSearchMatch {
  const normalizedQuery = normalizeSearchText(query)
  if (!normalizedQuery) return { kind: 'none' }
  const exactNode = graph.nodes.find((node) => [node.compoundId, node.chebiId, node.name].some((value) => normalizeSearchText(value) === normalizedQuery))
  if (exactNode) return { kind: 'node', nodeId: exactNode.compoundId }
  const fuzzyNode = graph.nodes.find((node) => [node.compoundId, node.chebiId, node.name, node.formula, node.smiles].some((value) => normalizeSearchText(value).includes(normalizedQuery)))
  if (fuzzyNode) return { kind: 'node', nodeId: fuzzyNode.compoundId }

  const compoundNames = new Map(graph.nodes.map((node) => [node.compoundId, node.name]))
  for (const pair of pairs) {
    const pairValues = [
      pair.key,
      ...pair.edgeGroupIds,
      pair.label,
      pair.sourceId,
      pair.targetId,
      compoundNames.get(pair.sourceId),
      compoundNames.get(pair.targetId),
    ]
    const edgeMatches = pair.edges.filter((edge) => homeEdgeMatches(edge, normalizedQuery))
    if (edgeMatches.length > 0 || pairValues.some((value) => normalizeSearchText(value).includes(normalizedQuery))) {
      return { kind: 'pair', pair, edges: edgeMatches }
    }
  }
  return { kind: 'none' }
}

function asRheaId(query: string) {
  const match = /^(?:rhea:([0-9]+)|([0-9]{4,6}))$/.exec(query)
  return match ? `rhea:${match[1] ?? match[2]}` : null
}

function homeEdgeMatches(edge: HomeGraphEdge, normalizedQuery: string) {
  const rheaId = asRheaId(normalizedQuery)
  if (rheaId) return normalizeSearchText(edge.reactionId) === rheaId
  const values = [
    edge.edgeId,
    edge.edgeGroupId,
    edge.reactionId,
    edge.enzymeId,
    edge.label,
    edge.direction,
    edge.sourceType,
    edge.reviewStatus,
    edge.card?.primaryName,
    edge.card?.uniprotId,
    edge.card?.databaseCode,
    edge.card?.organismName,
    edge.card?.ecNumber,
    edge.card?.reactionId,
    edge.card?.reactionEquation,
  ]
  return values.some((value) => normalizeSearchText(value).includes(normalizedQuery))
}

function resolvePathwayEndpoints(query: string, nodes: HomeGraphCompound[]) {
  const separators = [/\s*(?:->|=>|-->|→|到|至)\s*/i, /\s+\bto\b\s+/i, /\s*[，,;；]\s*/]
  for (const separator of separators) {
    const parts = query.split(separator).map((part) => part.trim()).filter(Boolean)
    if (parts.length >= 2) {
      const [startToken, ...endTokens] = parts
      if (!startToken || endTokens.length === 0) continue
      const startId = resolveHomeCompoundToken(startToken, nodes)
      const endId = resolveHomeCompoundToken(endTokens.join(' '), nodes)
      if (startId && endId && startId !== endId) return { startId, endId }
    }
  }
  const idMatches = query.match(/CHEBI:\d+|[A-Z]{2,}[-_:]?\d{2,}/gi) || []
  if (idMatches.length >= 2) {
    const [startToken, endToken] = idMatches
    if (!startToken || !endToken) return null
    const startId = resolveHomeCompoundToken(startToken, nodes)
    const endId = resolveHomeCompoundToken(endToken, nodes)
    if (startId && endId && startId !== endId) return { startId, endId }
  }
  return null
}

function resolveHomeCompoundToken(token: string, nodes: HomeGraphCompound[]) {
  const normalizedToken = normalizeSearchText(token)
  if (!normalizedToken) return null
  const exact = nodes.find((node) => [node.compoundId, node.chebiId, node.name].some((value) => normalizeSearchText(value) === normalizedToken))
  if (exact) return exact.compoundId
  const fuzzy = nodes.find((node) => [node.compoundId, node.chebiId, node.name].some((value) => normalizeSearchText(value).includes(normalizedToken)))
  return fuzzy?.compoundId ?? null
}

function normalizeSearchText(value: string | number | null | undefined) {
  return String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function pairKey(sourceId: string, targetId: string) { return `${sourceId}::${targetId}` }
function enzymeOffset(index: number, count: number) {
  return (index - (count - 1) / 2) * 5.2
}

function enzymeBandPath(source: Point, target: Point, index: number, count: number) {
  const lower = enzymeOffset(Math.max(0, index - 0.5), count)
  const upper = enzymeOffset(Math.min(count - 1, index + 0.5), count)
  return `${edgePath(source, target, lower)} Z ${edgePath(source, target, upper)} Z`
}

function edgePath(source: Point, target: Point, offset = 0) {
  const midX = (source.x + target.x) / 2
  const midY = (source.y + target.y) / 2
  const dx = target.x - source.x
  const dy = target.y - source.y
  const length = Math.max(Math.hypot(dx, dy), 0.001)
  const nx = -dy / length
  const ny = dx / length
  return `M ${source.x} ${source.y} Q ${midX + nx * offset} ${midY + ny * offset} ${target.x} ${target.y}`
}
function svgPointerDelta(svg: SVGSVGElement, startClientX: number, startClientY: number, clientX: number, clientY: number, scale = 1) {
  const rect = svg.getBoundingClientRect()
  // SVG's default xMidYMid meet uses one scale for both axes.
  const pixelsPerUnit = Math.max(0.001, Math.min(rect.width / HOME_VIEWBOX_WIDTH, rect.height / HOME_VIEWBOX_HEIGHT) * scale)
  return {
    x: (clientX - startClientX) / pixelsPerUnit,
    y: (clientY - startClientY) / pixelsPerUnit,
  }
}
function getNodeExpansionDirection(point: Point, camera: Point, scale = 1): ExpansionDirection | null {
  // Keep in step with the camera transform in the SVG: the camera group is
  // `translate(c + W/2, c + H/2) scale(z) translate(-W/2, -H/2)`, so a world
  // point p lands at `z*p + c + (1-z)*W/2`. The plain `p + c` only holds at z=1
  // and would misjudge the viewport edge as soon as the map is zoomed.
  const safeScale = Math.max(scale, 0.001)
  const viewportPoint = {
    x: point.x * safeScale + camera.x + (1 - safeScale) * (HOME_VIEWBOX_WIDTH / 2),
    y: point.y * safeScale + camera.y + (1 - safeScale) * (HOME_VIEWBOX_HEIGHT / 2),
  }
  const margin = 14
  const distances: Array<{ direction: ExpansionDirection; distance: number }> = [
    { direction: 'left', distance: viewportPoint.x },
    { direction: 'right', distance: HOME_VIEWBOX_WIDTH - viewportPoint.x },
    { direction: 'top', distance: viewportPoint.y },
    { direction: 'bottom', distance: HOME_VIEWBOX_HEIGHT - viewportPoint.y },
  ]
  const closest = distances.sort((a, b) => a.distance - b.distance)[0]
  return closest && closest.distance <= margin ? closest.direction : null
}
function clampPanelPosition(point: Point, bounds: PanelDragBounds) {
  const margin = 8
  return {
    x: clamp(point.x, margin, Math.max(margin, bounds.stageWidth - bounds.width - margin)),
    y: clamp(point.y, bounds.minTop, Math.max(bounds.minTop, bounds.stageHeight - bounds.bottomReserve - bounds.height)),
  }
}
function mapReadingArea(svg: SVGSVGElement, panel: HTMLElement | null) {
  const stage = svg.closest<HTMLElement>('.atlas-live-stage')
  const box = svg.getBoundingClientRect()
  const unit = Math.min(box.width / HOME_VIEWBOX_WIDTH, box.height / HOME_VIEWBOX_HEIGHT)
  if (!stage || !unit) return null
  const sidebar = stage.querySelector<HTMLElement>('.graph-filter-sidebar:not(.is-collapsed)')
  const card = panel?.getBoundingClientRect()
  // The sidebar slides into place. Use its final layout position, not the
  // intermediate transform returned while the transition is running.
  let left = box.left
  if (sidebar && sidebar.offsetWidth < box.width / 2) left += sidebar.offsetLeft + sidebar.offsetWidth
  let right = box.right
  let top = box.top + mapHeaderBottom(stage, box)
  let bottom = stage.querySelector('.atlas-tools')?.getBoundingClientRect().top ?? box.bottom
  if (card) {
    const horizontal = Math.max(card.left - left, right - card.right)
    const vertical = Math.max(card.top - top, bottom - card.bottom)
    if (horizontal >= 190 && (horizontal > vertical || card.top <= top + 24)) {
      if (card.left - left >= right - card.right) right = card.left
      else left = card.right
    } else if (card.top - top >= bottom - card.bottom) bottom = card.top
    else top = card.bottom
  }
  if (right <= left || bottom <= top) return null
  return {
    width: right - left, height: bottom - top, unit,
    target: {
      x: HOME_VIEWBOX_WIDTH / 2 + (left + right - box.left - box.right) / (2 * unit),
      y: HOME_VIEWBOX_HEIGHT / 2 + (top + bottom - box.top - box.bottom) / (2 * unit),
    },
  }
}
function mapHeaderBottom(stage: HTMLElement, stageRect: DOMRect) {
  const bar = stage.querySelector('.home-scope-feedback') ?? stage.querySelector('.home-search-band')
  return Math.max(0, (bar?.getBoundingClientRect().bottom ?? stageRect.top) - stageRect.top)
}
function panelBottomInset(panel: HTMLElement) {
  const inset = parseFloat(getComputedStyle(panel).getPropertyValue('--panel-bottom'))
  return Number.isFinite(inset) ? inset : 16
}
function clamp(value: number, min: number, max: number) { return Math.min(max, Math.max(min, value)) }
function wrapCompoundLabel(name: string) {
  const clean = name.replace(/\s+/g, ' ').trim()
  if (!clean) return ['Unknown compound']
  const maxLineLength = 16
  const rows: string[] = []
  let current = ''
  const pushCurrent = () => {
    if (!current.trim()) return
    rows.push(current.trim())
    current = ''
  }
  const appendPart = (part: string) => {
    let rest = part
    while (rest.length > 0) {
      const next = current ? `${current}${rest}` : rest.trimStart()
      if (next.length <= maxLineLength) {
        current = next
        return
      }
      if (current.trim()) {
        pushCurrent()
        continue
      }
      rows.push(rest.slice(0, maxLineLength))
      rest = rest.slice(maxLineLength)
    }
  }

  clean.split(/(\s+|-)/).forEach((part) => {
    if (!part) return
    appendPart(part)
  })
  pushCurrent()
  if (rows.length > 2) return [rows[0], `${rows[1].slice(0, maxLineLength - 1)}…`]
  return rows.length > 0 ? rows : [clean]
}

/* ---------------------------------------------------------------------------
 * Pathway detail sub-view: pure graph slicing + deterministic entity id used by
 * the in-map single-route detail view and its per-step enzyme picker.
 * ------------------------------------------------------------------------- */

/** The one composite group OR the plain edges that back an oriented step
 *  (source→target) in a union graph. A step is either a group (multi-enzyme
 *  pair → its per-enzyme edges live behind loadExpandedEdgeGroup, not in
 *  ``union.edges``) or the plain edges of a single-enzyme pair — never both. */
function resolvePathwayStepPair(union: HomeGraphData, fromId: string, toId: string) {
  const group = union.edgeGroups.find((item) => item.sourceCompoundId === fromId && item.targetCompoundId === toId) ?? null
  const edges = union.edges.filter((edge) => edge.sourceCompoundId === fromId && edge.targetCompoundId === toId)
  return { group, edges }
}

/** Subgraph of ``union`` that paints exactly one returned route: its chain
 *  compounds plus only each adjacent step's own group/single edges. Other
 *  routes' nodes and cross-edges are dropped, so the map shows one pathway. */
function buildPathwayChainGraph(card: HomePathwayCard, union: HomeGraphData): HomeGraphData {
  const keep = new Set(card.compoundIds)
  const nodes = union.nodes.filter((node) => keep.has(node.compoundId))
  const edgeGroups: HomeGraphEdgeGroup[] = []
  const edges: HomeGraphEdge[] = []
  for (let i = 0; i + 1 < card.compoundIds.length; i += 1) {
    const pair = resolvePathwayStepPair(union, card.compoundIds[i], card.compoundIds[i + 1])
    if (pair.group) edgeGroups.push(pair.group)
    pair.edges.forEach((edge) => edges.push(edge))
  }
  return { nodes, edges, edgeGroups }
}

/** Stable 1..stepCount list of {step, source/target id+name, groupId|null, edges}
 *  for the picker + drawer. Names resolve from the chain graph's own nodes. */
function buildPathwayDetailSteps(card: HomePathwayCard, chainGraph: HomeGraphData): PathwayDetailStep[] {
  const names = new Map(chainGraph.nodes.map((node) => [node.compoundId, node.name]))
  const name = (id: string) => names.get(id) ?? id
  const steps: PathwayDetailStep[] = []
  for (let i = 0; i + 1 < card.compoundIds.length; i += 1) {
    const sourceId = card.compoundIds[i]
    const targetId = card.compoundIds[i + 1]
    const pair = resolvePathwayStepPair(chainGraph, sourceId, targetId)
    steps.push({
      step: i + 1,
      sourceId,
      targetId,
      sourceName: name(sourceId),
      targetName: name(targetId),
      groupId: pair.group?.edgeGroupId ?? null,
      edges: pair.edges,
    })
  }
  return steps
}

/** Candidate enzymes backing one step, deduped by the library enzymeId. Name /
 *  organism / sourceType are display copies; ``enzymeId`` is kept verbatim (the
 *  genuine DB primary key) so a future download re-hydrates full records via
 *  POST /search/table/by-ids. ``uniprotId`` (accession) is the popup card's
 *  primary label when the backing edge/card carries one. */
function dedupeEnzymeChoices(edges: HomeGraphEdge[]): PathwayEnzymeChoice[] {
  const seen = new Set<string>()
  const out: PathwayEnzymeChoice[] = []
  edges.forEach((edge) => {
    if (!edge.enzymeId || seen.has(edge.enzymeId)) return
    seen.add(edge.enzymeId)
    const card = edge.card
    out.push({
      enzymeId: edge.enzymeId,
      uniprotId: card?.uniprotId ?? null,
      name: card?.primaryName || edge.label || edge.enzymeId,
      organismName: card?.organismName ?? null,
      sourceType: edge.sourceType ?? null,
      // 抄给抽屉与下载页用。不抄的话选完酶之后分数就丢了。
      deepSolnetScore: card?.deepSolnetScore ?? null,
      membrane: card?.membrane ?? null,
    })
  })
  return out
}

/** Deterministic id for an enzyme-picked route so it can coexist with the plain
 *  route under the same (start,end) downloads group. Hash is over the sorted
 *  per-step chosen enzymeIds — stable across StrictMode remounts (no Date.now()). */
function pathwayEnzymeEntityId(cardId: string, perStep: Array<{ step: number; enzymeIds: string[] }>): string {
  const payload = perStep.map((entry) => `${entry.step}:${[...entry.enzymeIds].sort().join(',')}`).join('|')
  let hash = 0x811c9dc5
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${cardId}#enz-${(hash >>> 0).toString(16)}`
}

/* ---------------------------------------------------------------------------
 * Per-step enzyme picker (right slide-in drawer) for the pathway detail bar's
 * 下载 button. It is NOT a modal: no backdrop, no auto-close from map operation —
 * the map behind stays fully operable. The picker shows ONE current step at a
 * time: a step-bar of chips at the top switches steps, and clicking that step's
 * composite edge on the map does too (bidirectional, driven by the parent's
 * pickerStepIndex). Composite step fan-outs are loaded lazily by the parent
 * (pickerGroupEdges) and shared with the map's expanded-edge rendering. Each
 * candidate card is keyed by the genuine library enzymeId (re-hydration door via
 * POST /search/table/by-ids) and shows the UniProt accession as its primary
 * label when present. Candidates deliberately ignore the map's filter sidebar.
 * ------------------------------------------------------------------------- */
function PathwayEnzymePickerDrawer({
  onSelection,
  card,
  steps,
  activeStepIndex,
  onActiveStepChange,
  groupEdges,
  groupLoadingIds,
  onClose,
  onAdd,
  onOpenEnzyme,
}: {
  card: HomePathwayCard
  steps: PathwayDetailStep[]
  onSelection: (ids: string[]) => void
  activeStepIndex: number
  onActiveStepChange: (index: number) => void
  groupEdges: Record<string, HomeGraphEdge[]>
  groupLoadingIds: string[]
  onClose: () => void
  onAdd: (entity: Entity) => void
  onOpenEnzyme: (enzymeId: string) => void
}) {
  const t = useT()
  /** enzymeId list per 1-based step number (multi-select, freely revisitable). */
  const [selection, setSelection] = useState<Record<number, string[]>>({})
  useEffect(() => {
    onSelection(Object.values(selection).flat())
  }, [selection, onSelection])

  const candidatesFor = (step: PathwayDetailStep): PathwayEnzymeChoice[] => {
    if (step.groupId) return dedupeEnzymeChoices(groupEdges[step.groupId] ?? [])
    return dedupeEnzymeChoices(step.edges)
  }
  const isLoading = (step: PathwayDetailStep) =>
    Boolean(step.groupId && groupLoadingIds.includes(step.groupId) && !groupEdges[step.groupId])

  const toggleChoice = (step: number, enzymeId: string) => {
    setSelection((prev) => {
      const current = prev[step] ?? []
      const has = current.includes(enzymeId)
      return { ...prev, [step]: has ? current.filter((id) => id !== enzymeId) : [...current, enzymeId] }
    })
  }

  const chosenStepCount = steps.reduce((count, step) => count + ((selection[step.step]?.length ?? 0) > 0 ? 1 : 0), 0)
  const canAdd = steps.length > 0 && steps.every((step) => (selection[step.step]?.length ?? 0) > 0)

  const handleAdd = () => {
    if (!canAdd) return
    const names = new Map<string, string>()
    steps.forEach((step) => {
      names.set(step.sourceId, step.sourceName)
      names.set(step.targetId, step.targetName)
    })
    const compoundNames = card.compoundIds.map((id) => names.get(id) ?? id)
    const firstId = card.compoundIds[0]
    const lastId = card.compoundIds[card.compoundIds.length - 1]
    const enzymesByStep: PathwayQueueStep[] = steps.map((step) => {
      const chosen = (selection[step.step] ?? [])
        .map((enzymeId) => candidatesFor(step).find((candidate) => candidate.enzymeId === enzymeId))
        .filter((candidate): candidate is PathwayEnzymeChoice => Boolean(candidate))
      return {
        step: step.step,
        sourceId: step.sourceId,
        sourceName: step.sourceName,
        targetId: step.targetId,
        targetName: step.targetName,
        enzymes: chosen,
      }
    })
    const entity: Entity = {
      id: pathwayEnzymeEntityId(card.pathwayId, steps.map((step) => ({ step: step.step, enzymeIds: selection[step.step] ?? [] }))),
      kind: 'pathway',
      name: `${names.get(firstId) ?? firstId} → ${names.get(lastId) ?? lastId}`,
      subtitle: t('{steps} steps · {compounds} compounds', { steps: card.stepCount, compounds: card.compoundIds.length }),
      description: card.summary,
      tags: ['Pathway'],
      fields: [],
      related: [],
      pathway: {
        startId: firstId,
        endId: lastId,
        compoundIds: card.compoundIds,
        compoundNames,
        stepCount: card.stepCount,
        enzymesByStep,
      },
    }
    onAdd(entity)
  }

  const activeStep = steps[activeStepIndex]
  const activeLoading = activeStep ? isLoading(activeStep) : false
  const activeCandidates = activeStep && !activeLoading ? candidatesFor(activeStep) : []

  return (
    <aside className="pw-enzyme-drawer" role="dialog" aria-label={t("Pick an enzyme for each pathway step")}>
      <header className="pw-drawer-header">
        <div>
          <strong>{t("Select enzymes per step")}</strong>
          <span>{t('Click a step below, or its edge on the map, to switch · you can change your picks at any time')}</span>
        </div>
        <button type="button" className="pw-drawer-close" onClick={onClose} title={t("Close")} aria-label={t("Close the enzyme picker")}>
          <X size={18} />
        </button>
      </header>

      <div className="pw-drawer-stepper" role="tablist" aria-label={t('Pathway steps, {count} total', { count: steps.length })}>
        {steps.map((step, index) => {
          const done = (selection[step.step]?.length ?? 0) > 0
          const isActive = index === activeStepIndex
          return (
            <button
              key={step.step}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`pw-drawer-chip${isActive ? ' is-active' : ''}${done ? ' is-done' : ''}`}
              onClick={() => onActiveStepChange(index)}
              title={`${t('Step {index}', { index: step.step })}: ${step.sourceName} → ${step.targetName}`}
              aria-label={`${t('Step {index}', { index: step.step })}, ${t(done ? 'picked' : 'not picked')}`}
            >
              <span className="pw-drawer-chip-tick">{done ? <Check size={12} /> : step.step}</span>
              <span className="pw-drawer-chip-name">{t('Step {index}', { index: step.step })}</span>
            </button>
          )
        })}
      </div>

      <div className="pw-drawer-body">
        {activeStep && (
          <section className="pw-drawer-step" key={activeStep.step}>
            <h4 className="pw-drawer-step-head">
              <span className="pw-drawer-step-idx">{activeStep.step}</span>
              <span className="pw-drawer-step-names">
                {activeStep.sourceName} <span className="pw-drawer-step-arrow">→</span> {activeStep.targetName}
              </span>
              {(selection[activeStep.step]?.length ?? 0) > 0 && (
                <span className="pw-drawer-step-count">{t('{count} picked', { count: selection[activeStep.step]?.length ?? 0 })}</span>
              )}
            </h4>
            {activeLoading ? (
              <p className="pw-drawer-step-loading">
                <NodeLinkSpin size="xs" /> {t('Loading enzymes for this step…')}
              </p>
            ) : activeCandidates.length === 0 ? (
              <p className="pw-drawer-step-empty">{t("No enzyme data for this step")}</p>
            ) : (
              <div className="pw-drawer-candidates">
                {activeCandidates.map((enzyme) => {
                  const checked = (selection[activeStep.step] ?? []).includes(enzyme.enzymeId)
                  const entryLabel = enzyme.uniprotId || enzyme.name
                  return (
                    <div key={enzyme.enzymeId} className={`pw-drawer-candidate ${checked ? 'is-checked' : ''}`}>
                      <label className="pw-drawer-candidate-main">
                        <input type="checkbox" checked={checked} onChange={() => toggleChoice(activeStep.step, enzyme.enzymeId)} />
                        <span className="pw-drawer-candidate-copy">
                          <strong className="pw-drawer-candidate-entry">{entryLabel}</strong>
                          {enzyme.uniprotId && enzyme.name && enzyme.name !== enzyme.uniprotId ? (
                            <em className="pw-drawer-candidate-name">{enzyme.name}</em>
                          ) : null}
                          {(enzyme.organismName || enzyme.sourceType || enzyme.deepSolnetScore != null) && (
                            <span className="pw-drawer-candidate-sub">
                              {enzyme.organismName ? <span className="pw-drawer-candidate-organism">{enzyme.organismName}</span> : null}
                              {enzyme.sourceType ? <span className="pw-drawer-candidate-src">{t(sourceLabel(enzyme.sourceType))}</span> : null}
                              {enzyme.deepSolnetScore != null ? (
                                <span className="pw-drawer-candidate-src" title={t("DeepSolNet model reference score — not a solubility label")}>
                                  {t('DeepSolNet prediction score')} {enzyme.deepSolnetScore.toFixed(3)}{enzyme.membrane === MEMBRANE_VALUE ? ` · ${t('Membrane')}` : ''}
                                </span>
                              ) : null}
                            </span>
                          )}
                        </span>
                      </label>
                      <button
                        type="button"
                        className="pw-drawer-candidate-open"
                        onClick={() => onOpenEnzyme(enzyme.enzymeId)}
                        title={t('View detail for {entry}', { entry: entryLabel })}
                        aria-label={t('View detail for {entry}', { entry: entryLabel })}
                      >
                        <ArrowUpRight size={13} />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="pw-drawer-footer">
        <span className="pw-drawer-count">
          {t('{picked}/{total} steps picked', { picked: chosenStepCount, total: steps.length })}
        </span>
        <button type="button" className="pw-drawer-add" disabled={!canAdd} onClick={handleAdd}>
          <ListPlus size={16} /> {t('Add to download list')}
        </button>
      </footer>
    </aside>
  )
}

/**
 * 「某个来源的一整批酶」折成一张卡之后，这张卡点开的抽屉 —— 被合并的酶必须仍然
 * 可达：能看、能挑、能进下载表。**不复用** `PathwayEnzymePickerDrawer`：那个绑死在
 * 通路多步选择上（`steps` / 每步 `selection` / `handleAdd` 组装 Pathway Entity），
 * 只借它的 CSS 类与行结构。
 *
 * 一行 = 一个酶。`unit.members` 已经由 `groupExpandedEdgesByEnzyme` 按 enzymeId
 * 去重，所以天然一酶一行，不必再 dedupe；而且每行保留着 backing edge
 * （`homeEnzymeToEntity` 要它才能进下载队列）。
 */
function MergedEnzymeDrawer({
  unit,
  compoundLabel,
  onClose,
  onOpenEnzyme,
  onToggleQueue,
  isQueued,
  onQueueMany,
}: {
  unit: ExpandedEdgeGroup
  compoundLabel: (compoundId: string) => string
  onClose: () => void
  onOpenEnzyme: (enzymeId: string) => void
  onToggleQueue: (entry: Entity) => void
  isQueued: (enzymeId: string) => boolean
  /** 批量入队。逐条调 `onToggleQueue` 是 O(n²)（见 App 的 `queueEntities`）。 */
  onQueueMany: (entries: Entity[]) => void
}) {
  const t = useT()
  const members = unit.members ?? []
  const [filter, setFilter] = useState('')
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    if (!needle) return members
    return members.filter((member) => {
      const card = member.representative.card
      return [member.label, card?.primaryName, card?.uniprotId, card?.databaseCode, card?.organismName, card?.enzymeId, member.enzymeId]
        .some((value) => (value || '').toLowerCase().includes(needle))
    })
  }, [members, filter])

  const pagination = useLocalPagination(rows.length)
  const { offset, pageSize, onPage } = pagination
  const visible = rows.slice(offset, offset + pageSize)
  const changeFilter = (value: string) => {
    setFilter(value)
    onPage(1)
  }
  useEffect(() => {
    bodyRef.current?.scrollTo(0, 0)
  }, [offset, pageSize, filter])

  const queuedCount = rows.reduce((count, member) => count + (isQueued(member.representative.card?.enzymeId || member.enzymeId) ? 1 : 0), 0)

  const entityOf = (member: ExpandedEdgeGroup) => {
    const edge = member.representative
    const enzymeId = edge.card?.enzymeId || edge.enzymeId
    return homeEnzymeToEntity(edge, enzymeId, compoundLabel(edge.sourceCompoundId), compoundLabel(edge.targetCompoundId))
  }

  const queueAll = () => {
    // 标签里写明数字，不做静默批量。
    onQueueMany(rows.map(entityOf))
    onClose()
  }

  return (
    <aside className="pw-enzyme-drawer merged-enzyme-drawer" role="dialog" aria-label={t('All {count} entries in this group', { count: members.length })}>
      <header className="pw-drawer-header">
        <div>
          <strong>{t('{source} group', { source: t(sourceLabel(unit.sourceType || '')) })}</strong>
          <span>{compoundLabel(unit.sourceId)} → {compoundLabel(unit.targetId)}</span>
        </div>
        <button type="button" className="pw-drawer-close" onClick={onClose} title={t("Close")} aria-label={t("Close the entry list")}>
          <X size={17} />
        </button>
      </header>

      <div className="merged-drawer-bar">
        <div className="pw-drawer-candidates-search">
          <Search size={13} />
          <input value={filter} onChange={(event) => changeFilter(event.target.value)} placeholder={t("Filter by accession, name or organism…")} />
          {filter && (
            <button type="button" onClick={() => changeFilter('')} title={t("Clear filter")}>
              <X size={12} />
            </button>
          )}
        </div>
        <p className="merged-drawer-count">
          {rows.length === members.length
            ? t('{count} entries', { count: members.length })
            : t('{count} of {total} entries', { count: rows.length, total: members.length })}
        </p>
      </div>

      <div ref={bodyRef} className="pw-drawer-body">
        {visible.length === 0 ? (
          <p className="pw-drawer-step-empty">{t('Nothing matches “{query}”.', { query: filter })}</p>
        ) : (
          <div className="pw-drawer-candidates">
            {visible.map((member) => {
              const edge = member.representative
              const enzymeId = edge.card?.enzymeId || edge.enzymeId
              const entryLabel = edge.card?.uniprotId || edge.card?.databaseCode || member.label || enzymeId
              const organism = edge.card?.organismName
              const checked = isQueued(enzymeId)
              return (
                <div key={member.key} className={`pw-drawer-candidate ${checked ? 'is-checked' : ''}`}>
                  <label className="pw-drawer-candidate-main">
                    <input type="checkbox" checked={checked} onChange={() => onToggleQueue(entityOf(member))} />
                    <span className="pw-drawer-candidate-copy">
                      <strong className="pw-drawer-candidate-entry">{entryLabel}</strong>
                      {edge.card?.primaryName && edge.card.primaryName !== entryLabel ? (
                        <em className="pw-drawer-candidate-name">{edge.card.primaryName}</em>
                      ) : null}
                      <span className="pw-drawer-candidate-sub">
                        {organism ? <span className="pw-drawer-candidate-organism">{organism}</span> : null}
                        <span className="pw-drawer-candidate-src">{t(sourceLabel(edge.sourceType))}</span>
                        {edge.card?.deepSolnetScore != null ? (
                          <span className="pw-drawer-candidate-src" title={t("DeepSolNet model reference score — not a solubility label")}>
                            {t('DeepSolNet prediction score')} {edge.card.deepSolnetScore.toFixed(3)}{edge.card.membrane === MEMBRANE_VALUE ? ` · ${t('Membrane')}` : ''}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    className="pw-drawer-candidate-open"
                    onClick={() => onOpenEnzyme(enzymeId)}
                    title={t('View detail for {entry}', { entry: entryLabel })}
                    aria-label={t('View detail for {entry}', { entry: entryLabel })}
                  >
                    <ArrowUpRight size={13} />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {rows.length > 0 && <ResultPagination {...pagination} />}
      <footer className="pw-drawer-footer">
        <span className="pw-drawer-count">
          {t('Queued')} {queuedCount} / {rows.length}
        </span>
        <button type="button" className="pw-drawer-add" onClick={queueAll} disabled={rows.length === 0}>
          <ListPlus size={16} /> {t('Add all to list ({count})', { count: rows.length })}
        </button>
      </footer>
    </aside>
  )
}



















