/** Navigation metadata has its own namespace; `step` is already a scientific control. */
export const JOURNEY_QUERY_KEY = "journey";
export const JOURNEY_STEP_QUERY_KEY = "journey-step";

/**
 * A journey address is not an experiment setting. Call after the decoder's existing length
 * check; retain every other key and every repeated scientific value for its strict validator.
 * The journey return owner independently admits the paper, stage and destination instrument.
 */
export function withoutJourneyHandoff(search: string): URLSearchParams {
  const query = new URLSearchParams(search);
  query.delete(JOURNEY_QUERY_KEY);
  query.delete(JOURNEY_STEP_QUERY_KEY);
  return query;
}
