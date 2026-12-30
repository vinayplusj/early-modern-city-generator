// Local u runs across the work. Positive v points away from the fortress.
// The implicit closing edge seals the footprint for clipping and area tests.
export const OUTWORK_SHAPES={
  ravelin:[[-.5,-.38],[0,.62],[.5,-.38]],
  lunette:[[-.40,-.44],[-.50,.02],[0,.56],[.50,.02],[.40,-.44]],
  tenaille:[[-.50,.48],[0,-.08],[.50,.48],[.44,.02],[0,-.52],[-.44,.02]],
  hornwork:[[-.39,-.46],[-.5,.54],[-.22,.28],[-.22,.06],
    [.22,.06],[.22,.28],[.5,.54],[.39,-.46]],
  crownwork:[[-.41,-.46],[-.50,.42],[-.32,.22],[-.32,.05],
    [-.15,.05],[-.15,.28],[0,.54],[.15,.28],[.15,.05],
    [.32,.05],[.32,.22],[.50,.42],[.41,-.46]]
};

// One kind can have several dimensions. Order controls first fit.
const sizes=[
  ["crownwork",70,32],["hornwork",58,30],
  ["crownwork",55,24],["hornwork",46,24],
  ["lunette",40,21],["tenaille",41,14],
  ["ravelin",32,19],["tenaille",37,12]
];
export const OUTWORK_FORMS=sizes.map(([kind,width,depth])=>
  [kind,OUTWORK_SHAPES[kind],width,depth]);
