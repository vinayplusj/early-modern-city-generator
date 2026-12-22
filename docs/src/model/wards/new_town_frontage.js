// Milestone 5.4. Routing and final classification use the same test.

export function newTownFrontage(
  state,
  mainEdges,
  otherRoads = []
) {
  const { graph, vorGraph } = state.routingMesh;
  const {
    wardRoleIndices,
    wardsWithRoles,
  } = state.wards;

  // Count all outside wards in the denominator.
  const outside = new Set(wardRoleIndices.outside);

  const min = Math.max(
    2,
    Math.ceil(outside.size / 10)
  );

  const max = Math.floor(
    3 * outside.size / 10
  );

  if (max < min) return null;

  // Protect the fortress core and its surrounding ring.
  const excluded = new Set(
    state.coreSet.outerIdsForHull
  );

  const wardOf = face =>
    wardsWithRoles[
      vorGraph.cells[face].wardId
    ].id;

  // Identify actual road frontage.

  const main = new Set(mainEdges);

  const roads = new Set([
    ...main,
    ...otherRoads.flatMap(r => r.edgeIds),
  ]);

  const frontage = new Map();
  const pairs = new Map();

  for (const id of roads) {
    const e = graph.edges[id];

    if (
      e.disabled ||
      e.flags.isWater ||
      !(e.length > 0)
    ) continue;

    const ids = graph.edgeCells[id]
      .map(wardOf)
      .filter(w =>
        outside.has(w) &&
        !excluded.has(w)
      );

    for (const wardId of ids) {
      const f = frontage.get(wardId) ?? {
        wardId,
        length: 0,
        mainLength: 0,
      };

      f.length += e.length;

      if (main.has(id)) {
        f.mainLength += e.length;
      }

      frontage.set(wardId, f);
    }

    // Both wards must share a Main Road segment.

    if (
      !main.has(id) ||
      ids.length !== 2 ||
      ids[0] === ids[1]
    ) continue;

    const [a, b] = ids.sort(
      (x, y) => x - y
    );

    const key = a + "/" + b;

    const pair = pairs.get(key) ?? {
      a,
      b,
      length: 0,
    };

    pair.length += e.length;

    pairs.set(key, pair);
  }

  if (frontage.size < min || !pairs.size) {
    return null;
  }

  // Build adjacency between eligible wards.
  // Two wards must share a positive-length dry edge.

  const links = new Map();

  for (const id of frontage.keys()) {
    const face =
      state.fieldsMeta.wardIdToFaceId[id];

    const neighbours = new Set();

    for (const e of graph.cells[face].edgeIds) {
      const edge = graph.edges[e];

      if (
        edge.disabled ||
        edge.flags.isWater ||
        !(edge.length > 0)
      ) continue;

      for (const other of graph.edgeCells[e]) {
        const w = wardOf(other);

        if (w !== id && frontage.has(w)) {
          neighbours.add(w);
        }
      }
    }

    links.set(id, neighbours);
  }

  // Prefer pairs with the longest shared Main Road.

  const ranked = [...pairs.values()].sort(
    (p, q) =>
      q.length - p.length ||
      p.a - q.a ||
      p.b - q.b
  );

  // Count each paired ward exactly once.

  function paired(group) {
    const ids = new Set();

    for (const { a, b } of ranked) {
      if (group.has(a) && group.has(b)) {
        ids.add(a);
        ids.add(b);
      }
    }

    return ids;
  }

  // Reject connected groups that cannot satisfy
  // the minimum size or the 50% requirement.

  const limits = new Map();

  for (const { a } of ranked) {
    if (limits.has(a)) continue;

    const component = new Set([a]);

    for (const id of component) {
      for (const other of links.get(id)) {
        component.add(other);
      }
    }

    const limit = Math.min(
      max,
      component.size,
      2 * paired(component).size
    );

    for (const id of component) {
      limits.set(id, limit);
    }
  }

  const seen = new Set();

  // Grow New Town one neighbouring ward at a time.

  function grow(group) {
    const wardIds = [...group].sort(
      (a, b) => a - b
    );

    const key = wardIds.join(",");

    if (seen.has(key)) return null;

    seen.add(key);

    const opposite = paired(group);

    const valid =
      group.size >= min &&
      2 * opposite.size >= group.size;

    if (group.size < limits.get(wardIds[0])) {
      const next = new Set();

      for (const id of group) {
        for (const w of links.get(id)) {
          if (!group.has(w)) next.add(w);
        }
      }

      const choices = [...next]
        .map(id => {
          const expanded = new Set(group).add(id);

          return {
            id,
            expanded,
            count: paired(expanded).size,
            ...frontage.get(id),
          };
        })
        .sort(
          (a, b) =>
            b.count - a.count ||
            b.mainLength - a.mainLength ||
            b.length - a.length ||
            a.id - b.id
        );

      for (const option of choices) {
        if (
          valid &&
          2 * option.count < option.expanded.size
        ) continue;

        const result = grow(option.expanded);

        if (result) return result;
      }
    }

    if (!valid) return null;

    const pairedWardIds = [...opposite].sort(
      (a, b) => a - b
    );

    return {
      wardIds,
      pairedWardIds,
      min,
      max,
      outsideCount: outside.size,

      share:
        group.size / outside.size,

      pairedShare:
        pairedWardIds.length / group.size,

      frontage:
        wardIds.map(id => frontage.get(id)),
    };
  }

  // Start from each eligible Main Road pair.

  for (const { a, b } of ranked) {
    if (limits.get(a) < min) continue;

    const result = grow(new Set([a, b]));

    if (result) return result;
  }

  return null;
}
