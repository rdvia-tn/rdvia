export interface Block {
  id: string;
  start: number;
  end: number;
}

export interface Placement {
  /** Column index inside the overlap group, from 0. */
  lane: number;
  /** Number of columns in the overlap group. */
  lanes: number;
}

/**
 * Side-by-side layout for overlapping blocks in one agenda column: each group of transitively overlapping
 * blocks is split into lanes; a block takes the first lane that is free at its start.
 */
export function layoutLanes(blocks: readonly Block[]): Map<string, Placement> {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  const result = new Map<string, Placement>();
  let group: { id: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;

  const flush = (): void => {
    for (const g of group) result.set(g.id, { lane: g.lane, lanes: laneEnds.length });
    group = [];
    laneEnds = [];
  };

  for (const block of sorted) {
    if (block.start >= groupEnd) {
      flush();
      groupEnd = block.end;
    } else {
      groupEnd = Math.max(groupEnd, block.end);
    }
    let lane = laneEnds.findIndex((end) => end <= block.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(block.end);
    } else {
      laneEnds[lane] = block.end;
    }
    group.push({ id: block.id, lane });
  }
  flush();
  return result;
}
