/** Line items of one report, keyed by the name the data source uses. */
export type StatementMetrics = Readonly<Record<string, number | null>>;

/**
 * Finds a line item by its exact name, trying the names in order. Names that
 * merely contain each other are different items: "总权益及总负债" is not "总负债",
 * and "少数股东权益" is not "股东权益". An unknown name is reported as missing.
 */
export function findMetric(metrics: StatementMetrics, names: readonly string[]): number | null {
  for (const name of names) {
    if (Object.hasOwn(metrics, name) && metrics[name] !== null) return metrics[name];
  }
  return null;
}
