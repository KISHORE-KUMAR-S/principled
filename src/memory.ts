import v8 from "node:v8";

/** Once all files are loaded, the type information adds about a quarter, and the rules need some too. */
export const WHILE_LOADING = 0.75;
export const WHILE_CHECKING = 0.95;

/** Measured on large projects: a character of source code takes up to 50 bytes. */
const BYTES_PER_CHARACTER = 50;

const MB = 1024 * 1024;

/** The part of the limit that is only for short-lived objects. */
const SHORT_LIVED = 192 * MB;

/** Stops with advice while there is still memory left for it. Node.js itself would crash. */
export function checkMemory(share: number, characters: number): void {
  const { used_heap_size: used, heap_size_limit } = v8.getHeapStatistics();
  const limit = heap_size_limit - SHORT_LIVED;
  if (used < limit * share) return;
  // At least double, because what the code imports from other folders isn't counted.
  const needed = Math.max(characters * BYTES_PER_CHARACTER, limit * 2);
  const size = Math.ceil(needed / MB / 1024) * 1024;
  throw new Error(
    `This project needs more memory than the ${Math.round(limit / MB)} MB Node.js may use. Check one folder at a time, such as "principled packages/app", or raise the limit with NODE_OPTIONS=--max-old-space-size=${size}`,
  );
}
