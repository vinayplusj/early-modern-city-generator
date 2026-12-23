// Stages 5 and 40 establish a main channel. The final shoreline or
// tributary depends on the actual curtain, dock and exits at Stage 111.
export function baseWaterKind(kind) {
  return kind === "river_mouth" || kind === "confluence" ? "river" : kind;
}

// The first river path runs from source to outlet. A tributary ends at
// the junction. The shared downstream channel belongs only to the main path.
export function riverPaths(water) {
  if (!water.riverOnMesh) return [];
  const paths = [{
    role: "main",
    points: water.riverOnMesh,
    vertexIds: water.riverVertexIds,
    edgeIds: water.riverEdgeIds,
  }];
  if (water.tributary) paths.push(water.tributary);
  return paths;
}

export function waterPaths(water) {
  const paths = riverPaths(water);
  if (water.shorelineOnMesh) {
    paths.push({
      role: "shoreline",
      points: water.shorelineOnMesh,
      edgeIds: water.shorelineEdgeIds,
    });
  }
  return paths;
}
