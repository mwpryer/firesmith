import type { DocumentIdRef, Sentinel } from "@/core/firestore";
import type { CollectionDef, WhereFilterOp } from "@/core/types";

export type DocumentData = Record<string, unknown>;

// Field for where()/orderBy(), dotted path or document id reference
export type FieldRef = string | DocumentIdRef;

export type Filter =
  | { type: "where"; field: FieldRef; op: WhereFilterOp; value: unknown }
  | { type: "or" | "and"; filters: readonly Filter[] };

// Neutral query AST each driver translates to its SDK
export type Constraint =
  | { type: "filter"; filter: Filter }
  | { type: "orderBy"; field: FieldRef; direction: "asc" | "desc" }
  | { type: "limit"; limit: number }
  | { type: "startAt"; values: readonly unknown[] }
  | { type: "startAfter"; values: readonly unknown[] }
  | { type: "endAt"; values: readonly unknown[] }
  | { type: "endBefore"; values: readonly unknown[] };

export interface QuerySpec {
  readonly source:
    | { readonly collection: string }
    | { readonly collectionGroup: string };
  readonly constraints: readonly Constraint[];
}

export interface RawSnapshot {
  readonly id: string;
  readonly path: string;
  readonly data: DocumentData;
}

export type WriteOptions =
  | { readonly merge: true; readonly mergeFields?: never }
  | { readonly mergeFields: readonly string[]; readonly merge?: never };

// Data is neutral, the driver converts it to SDK values
export type WriteOp =
  | {
      readonly type: "set";
      readonly path: string;
      readonly data: unknown;
      readonly options: WriteOptions | undefined;
    }
  | { readonly type: "update"; readonly path: string; readonly data: unknown }
  | { readonly type: "delete"; readonly path: string };

export interface TransactionOptions {
  readonly maxAttempts?: number;
}

export type Unsubscribe = () => void;

// Absent error handler must reach the SDK as absent, its default handling wins
export interface DocObserver {
  next(snapshot: RawSnapshot | null): void;
  error?(error: unknown): void;
}

export interface QueryObserver {
  next(snapshots: readonly RawSnapshot[]): void;
  error?(error: unknown): void;
}

// Turns neutral values into SDK's Timestamp, FieldValue and bytes type
export interface NativeAdapter {
  timestamp(seconds: number, nanoseconds: number): unknown;
  timestampFromDate(date: Date): unknown;
  fieldValue(sentinel: Sentinel): unknown;
  bytesFromUint8Array(bytes: Uint8Array): unknown;
}

// Writes apply to the SDK at once so its validation throws at the call
export interface BatchDriver {
  write(op: WriteOp): void;
  commit(): Promise<void>;
}

export interface TxDriver {
  readonly ref: unknown;
  get(path: string): Promise<RawSnapshot | null>;
  write(op: WriteOp): void;
}

export interface Driver {
  get(path: string): Promise<RawSnapshot | null>;
  add(collectionPath: string, data: unknown): Promise<string>;
  batch(): BatchDriver;
  runTransaction<T>(
    fn: (tx: TxDriver) => Promise<T>,
    options?: TransactionOptions,
  ): Promise<T>;

  query(query: QuerySpec): Promise<RawSnapshot[]>;
  count(query: QuerySpec): Promise<number>;
  sum(query: QuerySpec, field: string): Promise<number>;
  // Null when no document matches, empty set has no average
  average(query: QuerySpec, field: string): Promise<number | null>;

  onSnapshotDoc(path: string, observer: DocObserver): Unsubscribe;
  onSnapshotQuery(query: QuerySpec, observer: QueryObserver): Unsubscribe;

  docRef(path: string, def: CollectionDef): unknown;
  collectionRef(path: string, def: CollectionDef): unknown;
  queryRef(query: QuerySpec, def: CollectionDef): unknown;
}
