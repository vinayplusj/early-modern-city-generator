export function drawBoundaryAndNewTown(
  ctx,
  { newTown }
) {
  if (!(newTown?.poly?.length >= 3)) {
    return;
  }

  ctx.save();

  ctx.beginPath();

  // Draw the district boundary and any interior holes.

  for (const loop of [
    newTown.poly,
    ...(newTown.holes ?? []),
  ]) {
    if (loop.length < 3) continue;

    ctx.moveTo(
      loop[0].x,
      loop[0].y
    );

    for (let i = 1; i < loop.length; i++) {
      ctx.lineTo(
        loop[i].x,
        loop[i].y
      );
    }

    ctx.closePath();
  }

  // Translucent New Town fill.

  ctx.fillStyle = "rgba(193, 118, 67, 0.20)";

  ctx.fill("evenodd");

  // District outline.

  ctx.strokeStyle = "rgba(143, 79, 44, 0.82)";

  ctx.lineJoin = "round";

  ctx.lineWidth = 1.7;

  ctx.stroke();

  // Preserve any existing New Town street geometry.

  for (const street of newTown.streets ?? []) {
    if (!street || street.length < 2) continue;

    ctx.beginPath();

    ctx.moveTo(
      street[0].x,
      street[0].y
    );

    for (let i = 1; i < street.length; i++) {
      ctx.lineTo(
        street[i].x,
        street[i].y
      );
    }

    ctx.strokeStyle = "#c9b07b";

    ctx.lineWidth = 1.5;

    ctx.stroke();
  }

  ctx.restore();
}
