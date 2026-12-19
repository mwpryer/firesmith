export { collection } from "@/core/schema";
export type { CollectionOptions } from "@/core/schema";
export {
  arrayRemove,
  arrayUnion,
  deleteField,
  documentId,
  increment,
  isTimestampLike,
  serverTimestamp,
} from "@/core/firestore";
export type {
  ArrayRemoveSentinel,
  ArrayUnionSentinel,
  DeleteFieldSentinel,
  DocumentIdRef,
  DocumentReference,
  GeoPoint,
  IncrementSentinel,
  ServerTimestampSentinel,
  Timestamp,
  VectorValue,
} from "@/core/firestore";
export { FiresmithError } from "@/core/errors";

export type { Batch, Database, Transaction } from "@/core/database";
export type { Filter, TransactionOptions, Unsubscribe } from "@/core/driver";
export type {
  CollectionHandle,
  DocSnapshotObserver,
  DocumentHandle,
} from "@/core/handles";
export type {
  CursorValues,
  DocCursor,
  FilterBuilder,
  NumericField,
  OrderedQuery,
  OrderField,
  OrderValue,
  Query,
  QuerySnapshotObserver,
  WhereField,
  WhereOp,
  WhereOperand,
  WhereValue,
} from "@/core/query";

export type {
  ArrayElement,
  CollectionDef,
  Doc,
  DocMeta,
  FieldPath,
  InferOutput,
  MergeOptions,
  NumericFieldPath,
  OrderByDirection,
  SentinelFor,
  UpdateData,
  UpdatePaths,
  UpdateValue,
  ValueAtPath,
  WhereFilterOp,
  WithFieldValue,
} from "@/core/types";
