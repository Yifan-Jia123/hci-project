type Pair = { key: string; sourceId: string; targetId: string }

// Keep every direct reaction. A shared precursor requires two known outgoing
// directions. Unknown directions still count for direct adjacency.
export function graphFocus(
  pairs: readonly Pair[], nodeId: string | null, selectedPair: Pair | null,
  directed: (from: string, to: string) => boolean,
) {
  const nodes = new Set<string>()
  const direct = new Set<string>()
  const branches = new Set<string>()
  if (selectedPair) {
    nodes.add(selectedPair.sourceId)
    nodes.add(selectedPair.targetId)
    direct.add(selectedPair.key)
  } else if (nodeId) {
    nodes.add(nodeId)
    const precursors = new Set<string>()
    for (const { key, sourceId, targetId } of pairs) {
      if (sourceId !== nodeId && targetId !== nodeId) continue
      const other = sourceId === nodeId ? targetId : sourceId
      nodes.add(other)
      direct.add(key)
      if (directed(other, nodeId)) precursors.add(other)
    }
    // Bound the extra context even when the precursor is a metabolic hub.
    for (const { key, sourceId, targetId } of pairs) {
      if (branches.size >= 3) break
      const from = precursors.has(sourceId) ? sourceId : precursors.has(targetId) ? targetId : null
      if (!from) continue
      const to = from === sourceId ? targetId : sourceId
      if (nodes.has(to) || !directed(from, to)) continue
      branches.add(key)
      nodes.add(to)
    }
  }
  return { nodes, direct, branches }
}
