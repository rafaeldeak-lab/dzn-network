// Every layout divides a response exactly. A page never needs two responses.
export const RAIL_BLOCK = 24;

export function railPageSize(width: number) {
  return width >= 1270 ? 12 : width >= 864 ? 8 : width >= 731 ? 6 : 4;
}

export function railPage(index: number, total: number, size: number, step = 0) {
  const count = Math.max(1, Math.ceil(total / size));
  const page = (Math.min(Math.floor(index / size), count - 1) + step + count) % count;
  const start = page * size;
  return { page, count, start, block: Math.floor(start / RAIL_BLOCK), offset: start % RAIL_BLOCK };
}
