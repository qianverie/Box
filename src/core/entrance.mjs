// One projection per visible shortcut. Overflow entries keep their configured order.
export function partitionModules(visible) {
  return { primary: visible.slice(0, 5), overflow: visible.slice(5) };
}

// Coordinates share the same vanishing point in the 1600 × 960 entrance artwork.
const folds = [
  [837,292,866,284,666,654], [754,269,811,255,682,660],
  [611,236,716,212,701,660], [388,202,565,152,722,652], [-60,244,328,116,731,639],
];
export function projectPlanes(primary) {
  return (primary.length ? primary : [null]).map((module, i, items) => {
    const [x,y,u,v,base,hinge] = folds[folds.length - items.length + i];
    const shadow = (x, y) => (x - (1040 - y) * 0.92).toFixed(2);
    return {
      module,
      // Project the middle of this face onto the stage (the first 110 units are the rail).
      origin: ((1710 - 0.91 * (x + u) / 2 - 110) / 1490 * 100).toFixed(2) + '%',
      path: `M${x} ${y}L${u} ${v}V${hinge}L${shadow(u,hinge)} 1040H${shadow(x,base)}L${x} ${base}Z`,
    };
  });
}
