/**
 * @fileoverview math.js's `factory` with the signature its type declarations leave
 * out, for functions built from math.js's own at first use.
 * @module services/math/lazy-factory
 */

import { factory } from 'mathjs';

/** A lazy factory: `build` runs on first use, against the instance's final `dependencies`. */
export const lazyFactory = factory as unknown as (
  name: string,
  dependencies: string[],
  build: (dependencies: Record<string, unknown>) => unknown,
  meta?: unknown,
) => unknown;
