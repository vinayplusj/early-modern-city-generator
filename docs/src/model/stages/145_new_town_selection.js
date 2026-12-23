import {
  newTownFrontage,
} from "../wards/new_town_frontage.js";

import {
  assignOutsideRolesByBands,
} from "../wards/ward_role_outside.js";

import {
  setRole,
} from "../wards/ward_role_params.js";

import {
  runDistrictsStage,
} from "./90_districts.js";

import {
  perp,
  sub,
  unitOrNull,
} from "../../geom/primitives.js";

export function runNewTownSelectionStage({
  ctx,
  cx,
  cy,
  debug,
}) {
  const s = ctx.state;

  const gateId =
    s.gateAuthority.primaryGateId;

  const gate =
    s.gatePlan.gates[gateId];

  const main =
    s.primaryRouting.byIntent[
      "gate_" + gateId + "_exit"
    ];

  const { citadelSteps } =
    s.gatePlan.mainRoad;

  // Validate the final Primary Gate and Main Road.

  if (
    !main?.outward ||
    main.startGate !== gateId ||
    main.startNode !== gate.outerId ||
    main.goalNode !== gate.exitVertexId ||
    main.water.contacts.length ||

    new Set(main.nodePath).size !==
      main.nodePath.length ||

    !Number.isFinite(citadelSteps) ||
    citadelSteps < 2
  ) {
    throw Error(
      "[145] Invalid primary gate or exterior road"
    );
  }

  // Other exterior roads and the dock road
  // can provide additional frontage.

  const others =
    s.primaryRouting.primaryRoadsMeta.filter(
      r =>
        r !== main &&
        (
          r.outward ||
          r.intentId === "plaza_docks"
        )
    );

  const town = newTownFrontage(
    s,
    main.edgeIds,
    others
  );

  if (!town) {
    throw Error(
      "[145] Invalid final road frontage"
    );
  }

  const {
    wardsWithRoles: wards,
    wardRoleIndices: indices,
  } = s.wards;

  const selected = new Set(town.wardIds);

  // Assign final outside ward roles.

  assignOutsideRolesByBands({
    wards,

    outsideOrder:
      indices.outside.map(id => wards[id]),

    params: ctx.params,

    setRole,

    newTownIds: selected,
  });

  // Rebuild the districts using the final roles.

  s.districts = runDistrictsStage(
    wards,
    cx,
    cy
  );

  const district = s.districts.find(
    d => d.kind === "new_town"
  );

  if (
    !district?.polygon?.length ||

    district.memberWardIds.length !==
      selected.size ||

    district.memberWardIds.some(
      id => !selected.has(id)
    ) ||

    wards.some(
      w =>
        (w.role === "new_town") !==
        selected.has(w.id)
    )
  ) {
    throw Error(
      "[145] Inconsistent New Town district"
    );
  }

  const out = unitOrNull(
    sub(gate, { x: cx, y: cy })
  );

  if (!out) {
    throw Error(
      "[145] Missing New Town orientation"
    );
  }

  indices.newTown = town.wardIds.slice();

  s.newTown.newTown = {
    ...s.newTown.newTown,

    ...town,

    gate,

    gateId,

    citadelSteps,

    roadIntentId: main.intentId,

    rerouted: main.reroutedForFrontage,

    orientation: {
      out,
      side: perp(out),
    },

    poly: district.polygon,

    holes: district.holes,
  };

  debug.newTown = {
    ok: true,
    ...town,
    gateId,
    citadelSteps,
  };
}
