export type TaskTimeRange = { start: string | null; end: string | null };

/** @summary Derive the span of all effective source event times, never persist it. */
export function taskTimeRange(times: readonly string[]): TaskTimeRange {
  // The source schema normalizes every instant to UTC ISO milliseconds.
  let start: string | null = null;
  let end: string | null = null;
  for (const time of times) {
    if (start === null || time < start) start = time;
    if (end === null || time > end) end = time;
  }
  return { start, end };
}
