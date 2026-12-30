const MAX_COLUMNS = 160;
const MIN_COLUMNS = 44;
const HEIGHTS: Record<string, number> = { x: 24, u: 24, a: 17, t: 11, s: 5 };
const PRIORITY = "xuats";

/** Draws a run in miniature, using the replay timeline's colors. */
export function Tape({ tape, minColumns = MIN_COLUMNS }: { tape: string; minColumns?: number }) {
  const size = Math.ceil(tape.length / MAX_COLUMNS);
  const columns = Array.from({ length: Math.ceil(tape.length / size) }, (_, column) => {
    const slice = tape.slice(column * size, (column + 1) * size);
    return [...PRIORITY].find((code) => slice.includes(code)) ?? "s";
  });
  return (
    <svg className="tape" viewBox={`0 0 ${Math.max(columns.length, minColumns) * 3} 24`} preserveAspectRatio="none" aria-hidden="true">
      {columns.map((code, column) => (
        <rect key={column} className={`tape-${code}`} x={column * 3} y={24 - HEIGHTS[code]} width={2} height={HEIGHTS[code]} />
      ))}
    </svg>
  );
}
