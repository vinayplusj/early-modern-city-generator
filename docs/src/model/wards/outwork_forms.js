// Local coordinates are lateral u and outward v. Each entry gives kind,
// ring, width and depth in model units. Try the larger works first.
const horn=[[-.46,-.46],[-.35,.03],[-.5,.2],[-.32,.54],[-.15,.24],
  [-.15,.1],[.15,.1],[.15,.24],[.32,.54],[.5,.2],[.35,.03],[.46,-.46]];
const crescent=[[-.5,-.06],[0,.62],[.5,-.06],
  ...Array.from({length:11},(_,i)=>{
    const a=(i+1)*Math.PI/12;
    return [.5*Math.cos(a),-.06-.32*Math.sin(a)];
  })];
const arrow=[[-.5,-.38],[0,.62],[.5,-.38],[0,-.22]];
const crown=[[-.45,-.46],[-.37,.02],[-.5,.17],[-.36,.44],
  [-.24,.21],[-.24,.07],[-.12,.07],[-.12,.24],[0,.54],
  [.12,.24],[.12,.07],[.24,.07],[.24,.21],[.36,.44],
  [.5,.17],[.37,.02],[.45,-.46]];
const tenaille=[[-.5,.48],[0,-.08],[.5,.48],[.44,.02],
  [0,-.52],[-.44,.02]];
export const OUTWORK_FORMS=[
  ["crownwork",crown,70,32],["crownwork",crown,55,24],
  ["hornwork",horn,58,30],["hornwork",horn,46,24],
  ["demilune",crescent,40,21],["tenaille",tenaille,41,14],
  ["ravelin",arrow,32,19],["tenaille",tenaille,37,12]
];
