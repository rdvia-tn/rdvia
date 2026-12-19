import type { BusinessStats } from "./logic";
import { sampleStats } from "./sample";

/**
 * Where the stats page gets its numbers. Today: sample data, so the page can be built and reviewed before the backend
 * `business.stats` command (issue #29) exists. When it does, replace `fetchStats` by a call to
 * `run({ type: "business.stats", businessId, from, to })` and set `SAMPLE_DATA` to false: nothing else changes.
 */
export const SAMPLE_DATA = true;

export type StatsFetcher = (businessId: string, from: string, to: string) => Promise<BusinessStats>;

export const fetchStats: StatsFetcher = (_businessId, from, to) => Promise.resolve(sampleStats(from, to));
