type ReadPage<T> = (
  from: number,
  to: number,
) => PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>;

/**
 * A consulta deve pedir count exact, ordenar por uma chave estável e usar
 * range(from, to). O limite do servidor pode ser menor que o solicitado.
 */
export async function readPortfolioPages<T extends { id: string }>(
  fetchPage: ReadPage<T>,
): Promise<T[]> {
  const rows: T[] = [];
  const ids = new Set<string>();
  let expected: number | undefined;
  const failure = () => new Error("Leitura incompleta. Atualize os dados e tente novamente.");
  do {
    const { data, error, count } = await fetchPage(rows.length, rows.length + 499);
    if (error) throw error;
    if (count == null || !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data))
      throw failure();
    expected ??= count;
    if (count !== expected || data.length > expected - rows.length || (!data.length && count > 0))
      throw failure();
    for (const row of data) {
      if (!row?.id || ids.has(row.id)) throw failure();
      rows.push(row);
      ids.add(row.id);
    }
  } while (rows.length < expected);
  return rows;
}
