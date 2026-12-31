const PAGE_SIZE = 1000;

type Page = {data: unknown; count: number | null; error: unknown};
type ReadPage = (from: number, to: number, exact: boolean) => PromiseLike<Page>;

function incomplete() {
  return new Error('無法確認雲端資料完整，請重新讀取。');
}

/** The API can cap a requested range at fewer rows than PAGE_SIZE. */
export async function readCompleteRows<Row>(
  readPage: ReadPage,
  identify: (row: Row) => string,
  inScope: (row: Row) => boolean = () => true,
): Promise<Row[]> {
  async function read(expected?: readonly Row[]) {
    const rows: Row[] = [];
    const seen = new Set<string>();
    let total = expected?.length;
    let pages = 0;
    do {
      const exact = !expected || !pages;
      const {data, count, error} = await readPage(rows.length, rows.length + PAGE_SIZE - 1, exact);
      if (error) throw error;
      if (!Array.isArray(data)) throw incomplete();
      if (exact) {
        if (count === null || !Number.isSafeInteger(count) || count < 0 || (total !== undefined && count !== total)) {
          throw incomplete();
        }
        total = count;
      }
      if (total === undefined || data.length > PAGE_SIZE || rows.length + data.length > total || (!data.length && rows.length < total)) {
        throw incomplete();
      }
      for (const value of data as Row[]) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw incomplete();
        const id = identify(value);
        if (typeof id !== 'string' || !id.trim() || seen.has(id) || !inScope(value)) throw incomplete();
        if (expected && JSON.stringify(value) !== JSON.stringify(expected[rows.length])) throw incomplete();
        seen.add(id);
        rows.push(value);
      }
      pages++;
    } while (rows.length < total);
    return {rows, pages};
  }

  const {rows, pages} = await read();
  // Pages use separate transactions. Verify the full result again on a
  // multi-page read. The second scan needs an exact count only on its first
  // page, since every subsequent row must match the first scan.
  if (pages > 1) await read(rows);
  return rows;
}
