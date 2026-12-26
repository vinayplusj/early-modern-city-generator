// Distance fields use the audited boundary graph. Road samples and bridge
// decks belong to the transport layer and never shift field indices.
import {buildNaturalTransportGraph} from "../mesh/city_mesh/natural_graph_view.js";
import {computeAllFields} from "./compute_fields.js";
import {bindCurtainSources,pickNearestVertexId} from "./field_sources.js";
import {computeVertexDistanceField,makeDistanceToPlazaVertexSpec,makeDistanceToWallVertexSpec,
  makeDistanceToWaterVertexSpec} from "./distance_fields.js";
import {deriveBaseFaceFields} from "./derive_face_fields.js";

export function naturalFields(city){
  const {naturalTransport:transport,naturalPrimaryRoads:plan}=city.split;
  const {nodes,edges,cells}=transport.base;
  const graph=buildNaturalTransportGraph(transport.base,plan.bridges,plan.dock);
  const neighbours=graph.adj.map(row=>row.map(e=>({to:e.to,w:e.length})));
  const banks=new Set(edges.filter(e=>e.kind==="waterBank").flatMap(e=>[e.a,e.b]));
  const meshAccess={
    getVertexCount:()=>nodes.length, getFaceCount:()=>cells.length,
    iterVertexIds:()=>nodes.keys(), iterFaceIds:()=>cells.keys(),
    vertexXY:id=>nodes[id],
    faceBoundaryVertexIds:id=>cells[id].rings.flatMap(r=>r.nodeIds)
  };
  const plaza=[pickNearestVertexId(meshAccess,city.anchors.plaza)];
  const wall=bindCurtainSources(meshAccess,city.wallCurtain).ids;
  const water=[...banks].sort((a,b)=>a-b);
  // Include real deck landings for shortest paths, then keep only the
  // original CityMesh vertex slots. Disconnected banks are possible when
  // bridges are off. Record the existing finite-distance policy in that case.
  const routing={getVertexCount:()=>graph.nodes.length,iterVertexIds:()=>graph.nodes.keys(),
    vertexXY:id=>graph.nodes[id],vertexNeighboursWeighted:id=>neighbours[id]};
  const reachability={};
  function spec(make,ids){
    const item=make(ids);
    return {...item,compute(){
      const debugMeta=reachability[item.name]={};
      const distances=computeVertexDistanceField({meshAccess:routing,sourceVertexIds:ids,
        maxDistance:transport.audit.bridgesEnabled?Infinity:Number.MAX_VALUE,debugMeta});
      return distances.slice(0,nodes.length);
    }};
  }
  const computeSpecs=[spec(makeDistanceToPlazaVertexSpec,plaza),spec(makeDistanceToWallVertexSpec,wall)];
  if(water.length)computeSpecs.push(spec(makeDistanceToWaterVertexSpec,water));
  const fields=computeAllFields({meshAccess,computeSpecs});
  const derived=deriveBaseFaceFields({fields,meshAccess});
  if(derived.skipped)throw Error("[natural] Missing boundary rings for distance fields");
  fields.assertValid();
  const faceIdsByWard={};
  for(const c of cells)(faceIdsByWard[c.kind+":"+c.wardId]??=[]).push(c.id);
  return {fields,fieldsMeta:{schema:"natural_fields_v1",fields:fields.meta(),
    sources:{plaza,wall,water},faceIdsByWard,reachability}};
}
