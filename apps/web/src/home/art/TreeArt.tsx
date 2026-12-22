const ROWS = 6;
const [WIDTH, ROW, GAP] = [168, 9, 3];
/** Which leaf is proven; its bits say which half the path takes at each level. */
const LEAF = 21;

const CELLS = Array.from({ length: ROWS }, (_, row) => {
  const count = 2 ** row;
  const width = WIDTH / count;
  const onPath = LEAF >> (ROWS - 1 - row);
  return Array.from({ length: count }, (_, i) => ({
    x: i * width,
    y: row * (ROW + GAP),
    width: width - (row > 3 ? 1.5 : 2.5),
    role: i === onPath ? 'path' : row > 0 && i === (onPath ^ 1) ? 'sibling' : undefined,
    delay: (ROWS - 1 - row) * 0.16,
  }));
}).flat();

/** A hash tree as halves of halves: the note at the bottom, and what it lights on the way to the root. */
export function TreeArt() {
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${ROWS * (ROW + GAP) - GAP}`}
      width={WIDTH}
      className="art-halves"
      aria-hidden="true"
    >
      {CELLS.map((c) => (
        <rect
          key={`${c.x}-${c.y}`}
          x={c.x}
          y={c.y}
          width={c.width}
          height={ROW}
          rx="2"
          data-role={c.role}
          style={{ animationDelay: `${c.delay}s` }}
        />
      ))}
    </svg>
  );
}
