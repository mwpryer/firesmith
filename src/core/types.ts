import type { StandardSchemaV1 } from "@standard-schema/spec";

import type {
  ArrayRemoveSentinel,
  ArrayUnionSentinel,
  DeleteFieldSentinel,
  DocumentReference,
  GeoPoint,
  IncrementSentinel,
  Sentinel,
  ServerTimestampSentinel,
  Timestamp,
  VectorValue,
} from "@/core/firestore";

export interface CollectionDef<S extends StandardSchemaV1 = StandardSchemaV1> {
  readonly name: string;
  readonly schema: S;
  // Field paths to return as the raw SDK value instead of coerced
  readonly raw: ReadonlySet<string>;
}

export type InferOutput<S extends StandardSchemaV1> =
  StandardSchemaV1.InferOutput<S>;

// Read-only document metadata from the snapshot, never stored
export interface DocMeta {
  readonly path: string;
}

export type Doc<S extends StandardSchemaV1> = InferOutput<S> & {
  id: string;
  meta: DocMeta;
};

type Primitive =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | Date;

// Atomic Firestore types, the write and path machinery never recurses into them
type NeutralValue =
  | Timestamp
  | GeoPoint
  | DocumentReference
  | VectorValue
  | Uint8Array;

// Full-document write shape, Firestore bans sentinels inside arrays
export type WithFieldValue<T> = T extends Primitive | NeutralValue
  ? T
  : T extends ReadonlyArray<infer E>
    ? ReadonlyArray<E>
    : T extends object
      ? {
          [K in keyof T]: WithFieldValue<T[K]> | SentinelFor<NonNullable<T[K]>>;
        }
      : T;

// Sentinels valid on a field of type V so a wrong one is a compile error
export type SentinelFor<V> =
  | (V extends number ? IncrementSentinel : never)
  | (V extends ReadonlyArray<infer E>
      ? ArrayUnionSentinel<E> | ArrayRemoveSentinel<E>
      : never)
  // serverTimestamp() writes a Timestamp, so allow on Date/Timestamp fields
  | (V extends Date | Timestamp ? ServerTimestampSentinel : never);

// Record entry is never required, so deleteField() clears a path ending in one
type RecordEntryDelete<P> = P extends `${string}.${infer Rest}`
  ? RecordEntryDelete<Rest>
  : string extends P
    ? DeleteFieldSentinel
    : never;

// Map values nest sentinels, clear a field with deleteField() not undefined
export type UpdateValue<V> =
  | Exclude<WithFieldValue<V>, undefined>
  | SentinelFor<NonNullable<V>>
  | (undefined extends V ? DeleteFieldSentinel : never);

// Merge maps recursively, array elements and atomic values stay complete
export type UpdateData<T> = T extends FieldPathLeaf
  ? WithFieldValue<T>
  : {
      [K in keyof T]?:
        | Exclude<UpdateData<T[K]>, undefined>
        | SentinelFor<NonNullable<T[K]>>
        | (undefined extends T[K] ? DeleteFieldSentinel : never)
        | RecordEntryDelete<K>;
    };

// update() write shape, keyed by the field paths where() takes
export type UpdatePaths<T> = {
  [P in FieldPath<T>]?: UpdateValue<ValueAtPath<T, P>> | RecordEntryDelete<P>;
};

// Merge set options, two exclusive modes mirroring Firestore SetOptions
export type MergeOptions<T> =
  | { merge: true; mergeFields?: never }
  | { mergeFields: ReadonlyArray<FieldPath<T>>; merge?: never };

export type WhereFilterOp =
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "array-contains"
  | "in"
  | "not-in"
  | "array-contains-any";

export type OrderByDirection = "asc" | "desc";

export type ArrayElement<T> = T extends ReadonlyArray<infer E> ? E : never;

// Leaves where field path stops, arrays and neutral values query as a whole
type FieldPathLeaf = Primitive | NeutralValue | ReadonlyArray<unknown>;

// Dotted paths into nested maps, typed per field for where() and update()
export type FieldPath<T> = T extends object
  ? {
      [K in keyof T & string]:
        | K
        | (NonNullable<T[K]> extends FieldPathLeaf
            ? never
            : `${K}.${FieldPath<NonNullable<T[K]>>}`);
    }[keyof T & string]
  : never;

// FieldPath narrowed to paths whose leaf value is a number, for sum()/average()
export type NumericFieldPath<T> = {
  [P in FieldPath<T>]: [NonNullable<ValueAtPath<T, P>>] extends [never]
    ? never
    : NonNullable<ValueAtPath<T, P>> extends number
      ? P
      : never;
}[FieldPath<T>];

// Resolve the value type at a dotted path produced by FieldPath
export type ValueAtPath<T, P extends string> = T extends unknown
  ? P extends `${infer Head}.${infer Rest}`
    ? Head extends keyof T
      ? ValueAtPath<NonNullable<T[Head]>, Rest>
      : never
    : P extends keyof T
      ? T[P]
      : never
  : never;

// Never a real value, its message names the rule a call breaks
export interface Invalid<Message extends string> {
  readonly invalid: Message;
}

// Keys and values across every union member, a dotted key stays one name
type KeysOf<T> = T extends unknown ? keyof T : never;
type FieldAt<T, K> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : never
  : never;

// A document read writes back as is, its id and meta are never stored
type DocKeys<D> = D extends { id: string; meta: DocMeta }
  ? "id" | "meta"
  : never;

type Stray<D, T, Allowed = never> = {
  [K in keyof D]: K extends Allowed
    ? unknown
    : K extends KeysOf<T>
      ? StrayIn<D[K], NonNullable<FieldAt<T, K>>>
      : Invalid<`${K & string} is not a schema field`>;
};

type StrayIn<V, T> = V extends Primitive | NeutralValue | Sentinel
  ? unknown
  : V extends ReadonlyArray<infer E>
    ? T extends ReadonlyArray<infer F>
      ? ReadonlyArray<StrayIn<E, NonNullable<F>>>
      : unknown
    : T extends FieldPathLeaf
      ? unknown
      : Stray<V, T>;

// set() and add() data, excess property checks miss a variable and Firestore stores the stray field
export type Exact<D, T> = D & NoInfer<Stray<D, T, DocKeys<D>>>;

// update() data, excess property checks miss a variable and Firestore stores the stray field
export type ExactPaths<D, T> = D &
  NoInfer<{
    [K in keyof D]: K extends DocKeys<D>
      ? unknown
      : K extends FieldPath<T>
        ? StrayIn<D[K], NonNullable<ValueAtPath<T, K>>>
        : Invalid<`${K & string} is not a schema field`>;
  }>;
