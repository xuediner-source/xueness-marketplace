/** What was asked for and what the interface answered with, and how the two compare. */
export type ModelObservation = { id: string; at: string; sessionId?: string; providerId: string; requestedModel: string; returnedModels: string[]; protocol: string; outcome: 'success' | 'error' };
export type ObservationState = 'same' | 'different' | 'unreported';

export function observationState(row: Pick<ModelObservation, 'requestedModel' | 'returnedModels'>): ObservationState {
  if (!row.returnedModels.length) return 'unreported';
  return row.returnedModels.every(model => model === row.requestedModel) ? 'same' : 'different';
}
export function filterObservations(rows: ModelObservation[], query: string, filter: string) {
  const needle = query.trim().toLowerCase();
  return rows.filter(row => (filter === 'all' || observationState(row) === filter)
    && [row.providerId, row.requestedModel, ...row.returnedModels].join(' ').toLowerCase().includes(needle)).slice().reverse();
}

/** Every response with the same provider, request and answer: one comparison, seen `rows.length` times. */
export type Comparison = { key: string; state: ObservationState; providerId: string; requestedModel: string; returnedModels: string[]; rows: ModelObservation[] };
export const comparisonKey = (row: ModelObservation): string => JSON.stringify([row.providerId, row.requestedModel, row.returnedModels]);
/** `rows` newest first. What differs leads, then the most recent. */
export function comparisons(rows: readonly ModelObservation[]): Comparison[] {
  const byKey = new Map<string, Comparison>();
  for (const row of rows) {
    const key = comparisonKey(row), known = byKey.get(key);
    if (known) known.rows.push(row);
    else byKey.set(key, { key, state: observationState(row), providerId: row.providerId, requestedModel: row.requestedModel, returnedModels: row.returnedModels, rows: [row] });
  }
  return [...byKey.values()].sort((a, b) => Number(b.state === 'different') - Number(a.state === 'different'));
}
export function countStates(rows: readonly ModelObservation[]): Record<ObservationState, number> {
  const count = { same: 0, different: 0, unreported: 0 };
  for (const row of rows) count[observationState(row)] += 1;
  return count;
}
