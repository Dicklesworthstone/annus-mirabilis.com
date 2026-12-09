/** Keep authored order among usable or unassessed recordings and among historical records. */
export function currentWalkthroughsFirst<T>(
  entries: readonly T[],
  verified: Readonly<Record<string, boolean | undefined>>,
  idOf: (entry: T) => string,
): T[] {
  const available: T[] = [];
  const historical: T[] = [];
  for (const entry of entries) {
    if (verified[idOf(entry)] === false) historical.push(entry);
    else available.push(entry);
  }
  return [...available, ...historical];
}
