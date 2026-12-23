// docs/src/model/routing/blocked_edges.js
//
// Build a set of edge IDs that should be treated as blocked for routing.
// This is used by primary road routing on the Voronoi planar graph.
//
// Water contract (Milestone 5 direction):
// - If params.roadHardAvoidWater is true, edges flagged as water are blocked
//   UNLESS explicitly allowed as crossings (bridge/ford).
// - Stage 175 adds transverse spans to roadGraph after primary routing.
//   River edges still follow the channel and cannot carry road traffic.
// - Future stages can enable crossings by setting either:
//   - edge.flags.allowWaterCrossing = true, or
//   - edge.flags.isBridge = true / edge.flags.isFord = true, or
//   - params.roadAllowWaterCrossingEdgeIds = [edgeId, ...] (deterministic allowlist)

function toIdSet(maybeIds) {
  if (!maybeIds) return null;
  if (maybeIds instanceof Set) return maybeIds;
  if (Array.isArray(maybeIds)) return new Set(maybeIds);
  return null;
}

function edgeAllowsWaterCrossing(e, allowSet) {
  if (!e) return false;
  if (allowSet && allowSet.has(e.id)) return true;

  const f = e.flags || {};
  return Boolean(f.allowWaterCrossing || f.isBridge || f.isFord);
}

export function buildBlockedEdgeSet(graph, params) {
  const p = (params && typeof params === "object") ? params : {};
  const hardWater = Boolean(p.roadHardAvoidWater);
  const hardCitadel = Boolean(p.roadHardAvoidCitadel);

  if (!hardWater && !hardCitadel) return null;

  const allowCrossingSet = toIdSet(p.roadAllowWaterCrossingEdgeIds);

  const blocked = new Set();

  for (const e of graph?.edges || []) {
    if (!e || e.disabled) continue;

    const f = e.flags || {};

    // Hard water barrier: block water edges unless explicitly allowed.
    if (hardWater && f.isWater) {
      if (!edgeAllowsWaterCrossing(e, allowCrossingSet)) {
        blocked.add(e.id);
      }
    }

    // Citadel hard avoid stays unchanged.
    if (hardCitadel && f.nearCitadel) blocked.add(e.id);
  }

  return blocked;
}

export function buildRoadWaterIndex(
  graph,
  wet,
  plaza,
  blocked,
  waterOnly,
  expectedComponents
) {
  if (wet.has(plaza)) {
    throw new Error(
      "[140] Wet plaza source"
    );
  }

  const {
    cells,
    edgeCells,
    edges,
    adj,
  } = graph;

  const river = e =>
    e.flags.isWater &&
    e.flags.waterKind === "river";

  // Assign connected face groups.
  // River edges separate the two banks.

  const banks =
    new Array(cells.length).fill(-1);

  let count = 0;

  for (const face of cells) {
    if (banks[face.id] !== -1) continue;

    const queue = [face.id];

    banks[face.id] = count;

    for (
      let k = 0;
      k < queue.length;
      k++
    ) {
      for (
        const id of cells[queue[k]].edgeIds
      ) {
        if (river(edges[id])) continue;

        for (const next of edgeCells[id]) {
          if (banks[next] !== -1) continue;

          banks[next] = count;

          queue.push(next);
        }
      }
    }

    count++;
  }

  const expected =
    expectedComponents ?? (edges.some(river) ? 2 : 1);

  if (count !== expected) {
    throw new Error(
      "[140] Invalid river partition"
    );
  }

  // A dry edge belongs to one bank.

  const bank = id =>
    banks[edgeCells[id][0]];

  // Only call side() for dry vertices.

  const side = v =>
    bank(adj[v][0].edgeId);

  const home = side(plaza);

  // Preserve existing hard restrictions.
  // Add water and opposite-bank edges.

  const dryBlocked = new Set(blocked);

  for (const e of edges) {
    if (
      e.flags.isWater ||
      bank(e.id) !== home
    ) {
      dryBlocked.add(e.id);
    }
  }

  function classify({
    nodePath,
    edgeIds,
  }, dockId = null) {
    if (dockId !== null) {
  if (
    !wet.has(dockId) ||
    nodePath.at(-1) !== dockId ||
    !edgeIds.length ||

    nodePath
      .slice(0, -1)
      .some(v => wet.has(v)) ||

    edgeIds.some(id => dryBlocked.has(id))
  ) {
    throw new Error(
      "[140] Invalid dock approach"
    );
  }

  return {
    fromBank: home,

    toBank: bank(edgeIds.at(-1)),

    contacts: [{
      type: "dock",
      entry: dockId,
      exit: dockId,
      edgeIds: [],
      unresolved: false,
    }],

    unresolved: false,
  };
}
    if (
      wet.has(nodePath[0]) ||
      wet.has(nodePath.at(-1))
    ) {
      throw new Error(
        "[140] Road endpoint on water"
      );
    }

    const contacts = [];

    for (
      let i = 1;
      i < nodePath.length - 1;
      i++
    ) {
      if (!wet.has(nodePath[i])) continue;

      const start = i;

      // Collect a continuous water traversal.

      while (
        i < edgeIds.length &&
        edges[edgeIds[i]].flags.isWater
      ) {
        i++;
      }

      const ids = edgeIds.slice(start, i);

      const crosses =
        bank(edgeIds[start - 1]) !==
        bank(edgeIds[i]);

      const unresolved =
        ids.some(id => waterOnly.has(id)) ||
        (crosses && ids.length === 0);

      contacts.push({
        type: crosses
          ? "crossing"
          : ids.length
            ? "overlap"
            : "touch",

        entry: nodePath[start],

        exit: nodePath[i],

        edgeIds: ids,

        unresolved,
      });
    }

    return {
      fromBank: side(nodePath[0]),

      toBank: side(nodePath.at(-1)),

      contacts,

      unresolved:
        contacts.some(c => c.unresolved),
    };
  }

  return {
    banks,
    side,
    home,
    dryBlocked,
    classify,
  };
}
