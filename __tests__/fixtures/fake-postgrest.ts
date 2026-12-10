/**
 * A small in-memory stand-in for the Supabase query builder, for the tests of
 * DISPONIBLE-1: select, update and insert with the filters LEON uses (eq, is,
 * in, ilike, lt, gt), order, limit and range. Rows are plain objects.
 *
 * A column can be declared missing, as before the migration is applied: any
 * request that names it is refused the way PostgREST refuses it (42703 for a
 * read or a filter, PGRST204 for a written value), and nothing is changed.
 */

export type Row = Record<string, unknown>

type Filter = (row: Row) => boolean

interface OrderKey {
  column: string
  ascending: boolean
  nullsFirst: boolean
}

export interface FakeRequest {
  table: string
  kind: 'select' | 'update' | 'insert'
  values?: Row | Row[]
  columns: string[]
}

export interface FakeDatabase {
  tables: Record<string, Row[]>
  /** Columns the database does not have yet */
  missingColumns: Set<string>
  /** Every request, in order */
  requests: FakeRequest[]
  from(table: string): FakeBuilder
}

/** Plain column names of a select list (nested selections are not supported). */
function columnsOf(list: string): string[] {
  return list.split(',').map((part) => part.trim()).filter(Boolean)
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b))
}

class FakeBuilder implements PromiseLike<{ data: unknown; error: { code: string; message: string } | null; count?: number }> {
  private filters: Filter[] = []
  private named: string[] = []
  private orders: OrderKey[] = []
  private max: number | null = null
  private window: [number, number] | null = null
  private kind: 'select' | 'update' | 'insert' = 'select'
  private values: Row | Row[] | undefined
  private returning: string[] | null = null
  /** Columns a read returns; null for all of them */
  private projection: string[] | null = null

  constructor(private readonly db: FakeDatabase, private readonly table: string) {}

  select(list = '*'): this {
    const columns = list === '*' ? [] : columnsOf(list)
    if (this.kind === 'select') {
      this.named.push(...columns)
      this.projection = columns.length > 0 ? columns : null
    } else {
      this.returning = columns
    }
    return this
  }

  update(values: Row): this {
    this.kind = 'update'
    this.values = values
    return this
  }

  insert(values: Row | Row[]): this {
    this.kind = 'insert'
    this.values = values
    return this
  }

  eq(column: string, value: unknown): this {
    this.named.push(column)
    this.filters.push((row) => row[column] === value)
    return this
  }

  is(column: string, value: null): this {
    this.named.push(column)
    this.filters.push((row) => (row[column] ?? null) === value)
    return this
  }

  in(column: string, values: readonly unknown[]): this {
    this.named.push(column)
    this.filters.push((row) => values.includes(row[column]))
    return this
  }

  ilike(column: string, pattern: string): this {
    this.named.push(column)
    const needle = pattern.replace(/%/g, '').toLowerCase()
    this.filters.push((row) => String(row[column] ?? '').toLowerCase().includes(needle))
    return this
  }

  lt(column: string, value: unknown): this {
    this.named.push(column)
    this.filters.push((row) => row[column] !== null && row[column] !== undefined && compare(row[column], value) < 0)
    return this
  }

  gt(column: string, value: unknown): this {
    this.named.push(column)
    this.filters.push((row) => row[column] !== null && row[column] !== undefined && compare(row[column], value) > 0)
    return this
  }

  order(column: string, options: { ascending?: boolean; nullsFirst?: boolean } = {}): this {
    this.named.push(column)
    const ascending = options.ascending ?? true
    // PostgreSQL: NULLS LAST when ascending, NULLS FIRST when descending
    this.orders.push({ column, ascending, nullsFirst: options.nullsFirst ?? !ascending })
    return this
  }

  limit(count: number): this {
    this.max = count
    return this
  }

  range(from: number, to: number): this {
    this.window = [from, to]
    return this
  }

  private refusal(): { code: string; message: string } | null {
    const written = this.kind === 'select' ? [] : Object.keys(Array.isArray(this.values) ? this.values[0] ?? {} : this.values ?? {})
    for (const column of written) {
      if (this.db.missingColumns.has(column)) {
        return { code: 'PGRST204', message: `Could not find the '${column}' column of '${this.table}' in the schema cache` }
      }
    }
    for (const column of [...this.named, ...(this.returning ?? [])]) {
      if (this.db.missingColumns.has(column)) {
        return { code: '42703', message: `column ${this.table}.${column} does not exist` }
      }
    }
    return null
  }

  private matching(): Row[] {
    const rows = this.db.tables[this.table] ?? []
    return rows.filter((row) => this.filters.every((keep) => keep(row)))
  }

  private sorted(rows: Row[]): Row[] {
    if (this.orders.length === 0) return rows
    return [...rows].sort((a, b) => {
      for (const { column, ascending, nullsFirst } of this.orders) {
        const left = a[column] ?? null
        const right = b[column] ?? null
        if (left === null && right === null) continue
        if (left === null) return nullsFirst ? -1 : 1
        if (right === null) return nullsFirst ? 1 : -1
        const order = compare(left, right)
        if (order !== 0) return ascending ? order : -order
      }
      return 0
    })
  }

  private run(): { data: unknown; error: { code: string; message: string } | null } {
    this.db.requests.push({ table: this.table, kind: this.kind, values: this.values, columns: [...this.named] })
    const refusal = this.refusal()
    if (refusal) return { data: null, error: refusal }

    if (this.kind === 'insert') {
      const added = (Array.isArray(this.values) ? this.values : [this.values ?? {}]).map((row) => ({ ...row }))
      this.db.tables[this.table] = [...(this.db.tables[this.table] ?? []), ...added]
      return { data: this.returning ? added : null, error: null }
    }

    if (this.kind === 'update') {
      const changed = this.matching()
      for (const row of changed) Object.assign(row, this.values)
      return { data: this.returning ? changed.map((row) => ({ ...row })) : null, error: null }
    }

    let rows = this.sorted(this.matching())
    if (this.window) rows = rows.slice(this.window[0], this.window[1] + 1)
    if (this.max !== null) rows = rows.slice(0, this.max)
    const projection = this.projection
    const project = (row: Row): Row => (projection ? Object.fromEntries(projection.map((column) => [column, row[column]])) : { ...row })
    return { data: rows.map(project), error: null }
  }

  then<TResult1 = { data: unknown; error: { code: string; message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { code: string; message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }
}

export function createFakeDatabase(tables: Record<string, Row[]> = {}): FakeDatabase {
  const db: FakeDatabase = {
    tables,
    missingColumns: new Set(),
    requests: [],
    from: (table: string) => new FakeBuilder(db, table),
  }
  return db
}
