// Draw each deck in its own local coordinate system, along the road axis.
export function drawBridges(ctx, bridges = []) {
  for (const { deck: [a, b], width } of bridges) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const half = width / 2;
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
    ctx.fillStyle = "#553e2e";
    ctx.fillRect(0, -half - 1, length, width + 2);
    ctx.fillStyle = "#eabf80";
    ctx.fillRect(0, -half, length, width);
    ctx.fillStyle = "#93633f";
    for (let x = 2; x < length; x += 2.5) ctx.fillRect(x, -half, 0.7, width);
    for (const x of [0, length - 2]) {
      ctx.fillStyle = "#514839";
      ctx.fillRect(x, -half - 1.5, 2, width + 3);
      ctx.fillStyle = "#c2a47a";
      ctx.fillRect(x, -half, 2, width);
    }
    ctx.restore();
  }
}
