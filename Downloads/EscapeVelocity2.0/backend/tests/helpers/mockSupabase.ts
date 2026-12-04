import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { MeetingRow, SpeakerRow, TranscriptSegmentRow } from "../../src/database/types";

type TableName =
  | "meetings"
  | "speakers"
  | "transcript_segments"
  | "profiles"
  | "workspaces"
  | "workspace_members"
  | "user_sessions"
  | "user_preferences"
  | "share_links"
  | "meeting_tasks"
  | "meeting_decisions"
  | "meeting_translations"
  | "meeting_chat_messages"
  | "meeting_embeddings"
  | "meeting_emails"
  | "meeting_briefs";

interface QueryResult {
  data: unknown;
  error: { code?: string; message: string } | null;
}

class InMemoryQueryBuilder {
  private readonly store: InMemorySupabaseMock;
  private readonly table: TableName;
  private mode: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private payload: Record<string, unknown> | Record<string, unknown>[] | null = null;
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private filters: Array<(row: Record<string, unknown>) => boolean> = [];
  private orders: Array<{ column: string; ascending: boolean }> = [];
  private limitCount: number | null = null;
  private expectSingle: "single" | "maybeSingle" | null = null;
  private wantsSelectAfterWrite = false;

  constructor(store: InMemorySupabaseMock, table: TableName) {
    this.store = store;
    this.table = table;
  }

  select(_columns?: string): this {
    if (
      this.mode === "insert" ||
      this.mode === "upsert" ||
      this.mode === "update" ||
      this.mode === "delete"
    ) {
      this.wantsSelectAfterWrite = true;
    } else {
      this.mode = "select";
    }
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]): this {
    this.mode = "insert";
    this.payload = values;
    return this;
  }

  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options: { onConflict?: string; ignoreDuplicates?: boolean } = {}
  ): this {
    this.mode = "upsert";
    this.payload = values;
    this.upsertOptions = options;
    return this;
  }

  update(values: Record<string, unknown>): this {
    this.mode = "update";
    this.payload = values;
    return this;
  }

  delete(): this {
    this.mode = "delete";
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => (row[column] ?? null) === (value ?? null));
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push((row) => (row[column] ?? null) !== (value ?? null));
    return this;
  }

  is(column: string, value: null): this {
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    if (operator === "is" && value === null) {
      this.filters.push((row) => (row[column] ?? null) !== null);
    }
    return this;
  }

  in(column: string, values: unknown[]): this {
    const set = new Set(values);
    this.filters.push((row) => set.has(row[column]));
    return this;
  }

  gte(column: string, value: unknown): this {
    this.filters.push((row) => String(row[column] ?? "") >= String(value));
    return this;
  }

  lte(column: string, value: unknown): this {
    this.filters.push((row) => String(row[column] ?? "") <= String(value));
    return this;
  }

  order(column: string, options: { ascending?: boolean } = {}): this {
    this.orders.push({ column, ascending: options.ascending ?? true });
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  single(): Promise<QueryResult> {
    this.expectSingle = "single";
    return this.execute();
  }

  maybeSingle(): Promise<QueryResult> {
    this.expectSingle = "maybeSingle";
    return this.execute();
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute(): Promise<QueryResult> {
    return this.store.executeQuery({
      table: this.table,
      mode: this.mode,
      payload: this.payload,
      upsertOptions: this.upsertOptions,
      filters: this.filters,
      orders: this.orders,
      limitCount: this.limitCount,
      expectSingle: this.expectSingle,
      wantsSelectAfterWrite: this.wantsSelectAfterWrite,
    });
  }
}

export class InMemorySupabaseMock {
  public meetings = new Map<string, MeetingRow>();
  public speakers = new Map<string, SpeakerRow>();
  public segments = new Map<string, TranscriptSegmentRow>();
  public tables = new Map<TableName, Map<string, Record<string, unknown>>>();
  public failNextOperation: { table?: TableName; message: string; code?: string } | null = null;

  constructor() {
    this.initGenericTables();
  }

  private initGenericTables(): void {
    const names: TableName[] = [
      "profiles",
      "workspaces",
      "workspace_members",
      "user_sessions",
      "user_preferences",
      "share_links",
      "meeting_tasks",
      "meeting_decisions",
      "meeting_translations",
      "meeting_chat_messages",
      "meeting_embeddings",
      "meeting_emails",
      "meeting_briefs",
    ];
    for (const name of names) {
      this.tables.set(name, new Map());
    }
  }

  public asClient(): SupabaseClient {
    return {
      from: (table: TableName) => new InMemoryQueryBuilder(this, table),
    } as unknown as SupabaseClient;
  }

  public clear(): void {
    this.meetings.clear();
    this.speakers.clear();
    this.segments.clear();
    this.initGenericTables();
    this.failNextOperation = null;
  }

  public executeQuery(spec: {
    table: TableName;
    mode: "select" | "insert" | "upsert" | "update" | "delete";
    payload: Record<string, unknown> | Record<string, unknown>[] | null;
    upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean };
    filters: Array<(row: Record<string, unknown>) => boolean>;
    orders: Array<{ column: string; ascending: boolean }>;
    limitCount: number | null;
    expectSingle: "single" | "maybeSingle" | null;
    wantsSelectAfterWrite: boolean;
  }): QueryResult {
    if (
      this.failNextOperation &&
      (!this.failNextOperation.table || this.failNextOperation.table === spec.table)
    ) {
      const err = this.failNextOperation;
      this.failNextOperation = null;
      return { data: null, error: { code: err.code ?? "XX000", message: err.message } };
    }

    if (spec.mode === "select") return this.handleSelect(spec);
    if (spec.mode === "insert") return this.handleInsert(spec);
    if (spec.mode === "upsert") return this.handleUpsert(spec);
    if (spec.mode === "delete") return this.handleDelete(spec);
    return this.handleUpdate(spec);
  }

  private getRows(table: TableName): Record<string, unknown>[] {
    if (table === "meetings") return [...this.meetings.values()] as unknown as Record<string, unknown>[];
    if (table === "speakers") return [...this.speakers.values()] as unknown as Record<string, unknown>[];
    if (table === "transcript_segments") {
      return [...this.segments.values()] as unknown as Record<string, unknown>[];
    }
    return [...(this.tables.get(table)?.values() ?? [])];
  }

  private handleSelect(spec: {
    table: TableName;
    filters: Array<(row: Record<string, unknown>) => boolean>;
    orders: Array<{ column: string; ascending: boolean }>;
    limitCount: number | null;
    expectSingle: "single" | "maybeSingle" | null;
  }): QueryResult {
    let rows = this.getRows(spec.table).filter((row) => spec.filters.every((fn) => fn(row)));

    if (spec.orders.length > 0) {
      rows = [...rows].sort((a, b) => {
        for (const ord of spec.orders) {
          const av = a[ord.column];
          const bv = b[ord.column];
          let cmp = 0;
          if (typeof av === "number" && typeof bv === "number") {
            cmp = av - bv;
          } else {
            cmp = String(av ?? "").localeCompare(String(bv ?? ""));
          }
          if (cmp !== 0) return ord.ascending ? cmp : -cmp;
        }
        return 0;
      });
    }

    if (spec.limitCount !== null) {
      rows = rows.slice(0, spec.limitCount);
    }

    const cloned = rows.map((r) => structuredClone(r));

    if (spec.expectSingle === "single") {
      if (cloned.length !== 1) {
        return { data: null, error: { code: "PGRST116", message: "Expected single row" } };
      }
      return { data: cloned[0], error: null };
    }

    if (spec.expectSingle === "maybeSingle") {
      if (cloned.length > 1) {
        return { data: null, error: { code: "PGRST116", message: "Expected at most one row" } };
      }
      return { data: cloned[0] ?? null, error: null };
    }

    return { data: cloned, error: null };
  }

  private handleInsert(spec: {
    table: TableName;
    payload: Record<string, unknown> | Record<string, unknown>[] | null;
    expectSingle: "single" | "maybeSingle" | null;
    wantsSelectAfterWrite: boolean;
  }): QueryResult {
    const items = Array.isArray(spec.payload) ? spec.payload : spec.payload ? [spec.payload] : [];
    const inserted: Record<string, unknown>[] = [];
    const now = new Date().toISOString();

    for (const item of items) {
      if (spec.table === "meetings") {
        const id = (item.id as string) ?? randomUUID();
        const row: MeetingRow = {
          id,
          title: (item.title as string) ?? "Untitled meeting",
          status: (item.status as MeetingRow["status"]) ?? "created",
          platform: (item.platform as MeetingRow["platform"]) ?? "browser_tab",
          source_mode: (item.source_mode as MeetingRow["source_mode"]) ?? "tab",
          language: (item.language as string) ?? "en",
          translation_target_language: (item.translation_target_language as string | null) ?? null,
          user_id: (item.user_id as string | null) ?? null,
          workspace_id: (item.workspace_id as string | null) ?? null,
          anonymous_session_id: (item.anonymous_session_id as string | null) ?? null,
          created_at: (item.created_at as string) ?? now,
          ended_at: (item.ended_at as string | null) ?? null,
          duration_seconds: (item.duration_seconds as number | null) ?? null,
          share_token: (item.share_token as string | null) ?? null,
          share_revoked_at: (item.share_revoked_at as string | null) ?? null,
          notes_json: (item.notes_json as MeetingRow["notes_json"]) ?? null,
          deleted_at: (item.deleted_at as string | null) ?? null,
        };
        if (this.meetings.has(id)) {
          return { data: null, error: { code: "23505", message: "Duplicate meeting id" } };
        }
        this.meetings.set(id, row);
        inserted.push(structuredClone(row) as unknown as Record<string, unknown>);
      } else {
        const map = this.tables.get(spec.table);
        if (map) {
          const id = (item.id as string) ?? randomUUID();
          const row = {
            created_at: now,
            updated_at: now,
            ...structuredClone(item),
            id,
          };
          map.set(id, row);
          inserted.push(structuredClone(row));
        }
      }
    }

    if (!spec.wantsSelectAfterWrite) return { data: null, error: null };
    if (spec.expectSingle === "single") return { data: inserted[0] ?? null, error: null };
    if (spec.expectSingle === "maybeSingle") return { data: inserted[0] ?? null, error: null };
    return { data: inserted, error: null };
  }

  private handleUpsert(spec: {
    table: TableName;
    payload: Record<string, unknown> | Record<string, unknown>[] | null;
    upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean };
    expectSingle: "single" | "maybeSingle" | null;
    wantsSelectAfterWrite: boolean;
  }): QueryResult {
    const items = Array.isArray(spec.payload) ? spec.payload : spec.payload ? [spec.payload] : [];
    const saved: Record<string, unknown>[] = [];
    const now = new Date().toISOString();

    for (const item of items) {
      if (spec.table === "transcript_segments") {
        const meetingId = item.meeting_id as string;
        if (!this.meetings.has(meetingId)) {
          return {
            data: null,
            error: { code: "23503", message: "Foreign key violation on transcript_segments.meeting_id" },
          };
        }
        const id = item.id as string;
        const existing = this.segments.get(id);
        if (existing && spec.upsertOptions.ignoreDuplicates) {
          saved.push(structuredClone(existing) as unknown as Record<string, unknown>);
          continue;
        }
        const row: TranscriptSegmentRow = {
          id,
          meeting_id: meetingId,
          speaker_id: (item.speaker_id as number | null) ?? null,
          text: item.text as string,
          start_time: Number(item.start_time),
          end_time: Number(item.end_time),
          created_at: existing?.created_at ?? now,
        };
        this.segments.set(id, row);
        saved.push(structuredClone(row) as unknown as Record<string, unknown>);
      } else if (spec.table === "speakers") {
        const meetingId = item.meeting_id as string;
        if (!this.meetings.has(meetingId)) {
          return {
            data: null,
            error: { code: "23503", message: "Foreign key violation on speakers.meeting_id" },
          };
        }
        const speakerId = Number(item.speaker_id);
        const compositeKey = `${meetingId}:${speakerId}`;
        const existing = this.speakers.get(compositeKey);
        if (existing && spec.upsertOptions.ignoreDuplicates) {
          saved.push(structuredClone(existing) as unknown as Record<string, unknown>);
          continue;
        }
        const row: SpeakerRow = {
          id: existing?.id ?? randomUUID(),
          meeting_id: meetingId,
          speaker_id: speakerId,
          display_name: item.display_name as string,
        };
        this.speakers.set(compositeKey, row);
        saved.push(structuredClone(row) as unknown as Record<string, unknown>);
      } else {
        const map = this.tables.get(spec.table);
        if (map) {
          const conflictCols = (spec.upsertOptions.onConflict ?? "id")
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean);
          let matchKey: string | null = null;
          for (const [k, existing] of map.entries()) {
            if (conflictCols.every((col) => (existing[col] ?? null) === (item[col] ?? null))) {
              matchKey = k;
              break;
            }
          }
          if (matchKey) {
            if (spec.upsertOptions.ignoreDuplicates) {
              continue;
            }
            const merged = {
              ...map.get(matchKey)!,
              ...structuredClone(item),
              updated_at: now,
            };
            map.set(matchKey, merged);
            saved.push(structuredClone(merged));
          } else {
            const id = (item.id as string) ?? randomUUID();
            const row = {
              created_at: now,
              updated_at: now,
              ...structuredClone(item),
              id,
            };
            map.set(id, row);
            saved.push(structuredClone(row));
          }
        }
      }
    }

    if (!spec.wantsSelectAfterWrite) return { data: null, error: null };
    if (spec.expectSingle === "single") return { data: saved[0] ?? null, error: null };
    if (spec.expectSingle === "maybeSingle") return { data: saved[0] ?? null, error: null };
    return { data: saved, error: null };
  }

  private handleUpdate(spec: {
    table: TableName;
    payload: Record<string, unknown> | Record<string, unknown>[] | null;
    filters: Array<(row: Record<string, unknown>) => boolean>;
    expectSingle: "single" | "maybeSingle" | null;
    wantsSelectAfterWrite: boolean;
  }): QueryResult {
    const patch = (spec.payload ?? {}) as Record<string, unknown>;
    const updatedRows: Record<string, unknown>[] = [];

    if (spec.table === "meetings") {
      for (const [id, row] of this.meetings.entries()) {
        const record = row as unknown as Record<string, unknown>;
        if (spec.filters.every((fn) => fn(record))) {
          if (patch.share_token) {
            for (const other of this.meetings.values()) {
              if (other.id !== id && other.share_token === patch.share_token) {
                return { data: null, error: { code: "23505", message: "Duplicate share_token" } };
              }
            }
          }
          const next = { ...row, ...patch } as MeetingRow;
          this.meetings.set(id, next);
          updatedRows.push(structuredClone(next) as unknown as Record<string, unknown>);
        }
      }
    } else {
      const map = this.tables.get(spec.table);
      if (map) {
        for (const [id, row] of map.entries()) {
          if (spec.filters.every((fn) => fn(row))) {
            const next = { ...row, ...structuredClone(patch), updated_at: new Date().toISOString() };
            map.set(id, next);
            updatedRows.push(structuredClone(next));
          }
        }
      }
    }

    if (!spec.wantsSelectAfterWrite) return { data: null, error: null };
    if (spec.expectSingle === "single") return { data: updatedRows[0] ?? null, error: null };
    if (spec.expectSingle === "maybeSingle") return { data: updatedRows[0] ?? null, error: null };
    return { data: updatedRows, error: null };
  }

  private handleDelete(spec: {
    table: TableName;
    filters: Array<(row: Record<string, unknown>) => boolean>;
  }): QueryResult {
    const map = this.tables.get(spec.table);
    if (map) {
      for (const [id, row] of map.entries()) {
        if (spec.filters.every((fn) => fn(row))) {
          map.delete(id);
        }
      }
    }
    return { data: null, error: null };
  }
}
