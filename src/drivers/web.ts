import {
  addDoc as webAddDoc,
  and as webAnd,
  arrayRemove as webArrayRemove,
  arrayUnion as webArrayUnion,
  average as webAverage,
  Bytes as WebBytes,
  collection as webCollection,
  collectionGroup as webCollectionGroup,
  deleteField as webDeleteField,
  doc as webDoc,
  documentId as webDocumentId,
  endAt as webEndAt,
  endBefore as webEndBefore,
  getAggregateFromServer,
  getCountFromServer,
  getDoc as webGetDoc,
  getDocs,
  increment as webIncrement,
  limit as webLimit,
  onSnapshot as webOnSnapshot,
  or as webOr,
  orderBy as webOrderBy,
  query as webQuery,
  runTransaction as webRunTransaction,
  serverTimestamp as webServerTimestamp,
  startAfter as webStartAfter,
  startAt as webStartAt,
  sum as webSum,
  Timestamp as WebTimestamp,
  where as webWhere,
  writeBatch as webWriteBatch,
  type DocumentData as WebDocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type FieldPath as WebFieldPath,
  type FieldValue as WebFieldValue,
  type Firestore,
  type FirestoreDataConverter,
  type Query,
  type QueryCompositeFilterConstraint,
  type QueryFieldFilterConstraint,
  type QueryNonFilterConstraint,
  type QueryDocumentSnapshot,
  type SetOptions,
  type SnapshotOptions,
} from "firebase/firestore";

import { readSnapshot, toNative, toNativeData } from "@/core/coerce";
import type {
  BatchDriver,
  Constraint,
  DocObserver,
  DocumentData,
  Driver,
  FieldRef,
  Filter,
  NativeAdapter,
  QueryObserver,
  QuerySpec,
  RawSnapshot,
  TransactionOptions,
  TxDriver,
  Unsubscribe,
  WriteOp,
  WriteOptions,
} from "@/core/driver";
import { FiresmithError } from "@/core/errors";
import {
  ArrayRemoveSentinel,
  ArrayUnionSentinel,
  DeleteFieldSentinel,
  IncrementSentinel,
  type Sentinel,
  ServerTimestampSentinel,
} from "@/core/firestore";
import type { CollectionDef } from "@/core/types";

// Pending serverTimestamp() reads null, estimate from clock for the Date type
const SNAPSHOT_OPTIONS: SnapshotOptions = { serverTimestamps: "estimate" };

// Shared shape of WriteBatch and Transaction, their union is not callable
interface Writer {
  set(ref: DocumentReference, data: DocumentData, options: SetOptions): unknown;
  update(ref: DocumentReference, data: DocumentData): unknown;
  delete(ref: DocumentReference): unknown;
}

// Driver for the firebase modular functional web SDK
export class WebDriver implements Driver {
  readonly #fs: Firestore;
  readonly #native: NativeAdapter;
  readonly #converters = new WeakMap<
    CollectionDef,
    FirestoreDataConverter<DocumentData, WebDocumentData>
  >();

  constructor(firestore: Firestore) {
    this.#fs = firestore;
    this.#native = {
      timestamp: (seconds, nanoseconds) =>
        new WebTimestamp(seconds, nanoseconds),
      timestampFromDate: (date) => WebTimestamp.fromDate(date),
      fieldValue: (sentinel) => this.#fieldValue(sentinel),
      bytesFromUint8Array: (bytes) => WebBytes.fromUint8Array(bytes),
    };
  }

  #fieldValue(sentinel: Sentinel): WebFieldValue {
    if (sentinel instanceof ServerTimestampSentinel) {
      return webServerTimestamp();
    }
    if (sentinel instanceof IncrementSentinel) {
      return webIncrement(sentinel.by);
    }
    if (sentinel instanceof ArrayUnionSentinel) {
      return webArrayUnion(...this.#values(sentinel.values));
    }
    if (sentinel instanceof ArrayRemoveSentinel) {
      return webArrayRemove(...this.#values(sentinel.values));
    }
    if (sentinel instanceof DeleteFieldSentinel) {
      return webDeleteField();
    }
    throw new FiresmithError("Unknown sentinel");
  }

  #values(values: readonly unknown[]): unknown[] {
    return values.map((value) => toNative(value, this.#native));
  }

  // SDK compares refs by converter identity, so each def keeps one
  #converter(
    def: CollectionDef,
  ): FirestoreDataConverter<DocumentData, WebDocumentData> {
    let converter = this.#converters.get(def);
    if (!converter) {
      converter = {
        toFirestore: (model) => toNativeData(model, this.#native),
        fromFirestore: (
          snapshot: QueryDocumentSnapshot<WebDocumentData>,
          options: SnapshotOptions,
        ) =>
          readSnapshot(def, {
            id: snapshot.id,
            path: snapshot.ref.path,
            data: snapshot.data(
              options.serverTimestamps ? options : SNAPSHOT_OPTIONS,
            ),
          }),
      };
      this.#converters.set(def, converter);
    }

    return converter;
  }

  #write(writer: Writer, op: WriteOp): void {
    const ref = webDoc(this.#fs, op.path);
    switch (op.type) {
      case "set":
        writer.set(
          ref,
          toNativeData(op.data, this.#native),
          setOptions(op.options),
        );
        return;
      case "update":
        writer.update(ref, toNativeData(op.data, this.#native));
        return;
      case "delete":
        writer.delete(ref);
    }
  }

  #query({ source, constraints }: QuerySpec): Query {
    const base: Query =
      "collection" in source
        ? webCollection(this.#fs, source.collection)
        : webCollectionGroup(this.#fs, source.collectionGroup);

    const filters = constraints.flatMap((constraint) =>
      constraint.type === "filter" ? [this.#filter(constraint.filter)] : [],
    );
    const rest = constraints.flatMap((constraint) =>
      constraint.type === "filter" ? [] : [this.#constraint(constraint)],
    );

    // A composite filter must be the only top-level filter, so AND them into one
    return filters.length === 0
      ? webQuery(base, ...rest)
      : webQuery(base, webAnd(...filters), ...rest);
  }

  #filter(
    filter: Filter,
  ): QueryFieldFilterConstraint | QueryCompositeFilterConstraint {
    switch (filter.type) {
      case "where":
        return webWhere(
          fieldRef(filter.field),
          filter.op,
          toNative(filter.value, this.#native),
        );
      case "or":
        return webOr(...filter.filters.map((f) => this.#filter(f)));
      case "and":
        return webAnd(...filter.filters.map((f) => this.#filter(f)));
    }
  }

  #constraint(
    constraint: Exclude<Constraint, { type: "filter" }>,
  ): QueryNonFilterConstraint {
    switch (constraint.type) {
      case "orderBy":
        return webOrderBy(fieldRef(constraint.field), constraint.direction);
      case "limit":
        return webLimit(constraint.limit);
      case "startAt":
        return webStartAt(...this.#values(constraint.values));
      case "startAfter":
        return webStartAfter(...this.#values(constraint.values));
      case "endAt":
        return webEndAt(...this.#values(constraint.values));
      case "endBefore":
        return webEndBefore(...this.#values(constraint.values));
    }
  }

  async get(path: string): Promise<RawSnapshot | null> {
    return rawSnapshot(await webGetDoc(webDoc(this.#fs, path)));
  }

  async add(collectionPath: string, data: unknown): Promise<string> {
    const ref = await webAddDoc(
      webCollection(this.#fs, collectionPath),
      toNativeData(data, this.#native),
    );

    return ref.id;
  }

  batch(): BatchDriver {
    const batch = webWriteBatch(this.#fs);

    return {
      write: (op) => this.#write(batch, op),
      commit: () => batch.commit(),
    };
  }

  runTransaction<T>(
    fn: (tx: TxDriver) => Promise<T>,
    options?: TransactionOptions,
  ): Promise<T> {
    return webRunTransaction(
      this.#fs,
      (transaction) =>
        fn({
          ref: transaction,
          get: async (path) =>
            rawSnapshot(await transaction.get(webDoc(this.#fs, path))),
          write: (op) => this.#write(transaction, op),
        }),
      options,
    );
  }

  async query(query: QuerySpec): Promise<RawSnapshot[]> {
    const snapshot = await getDocs(this.#query(query));

    return snapshot.docs.map((doc) => ({
      id: doc.id,
      path: doc.ref.path,
      data: doc.data(SNAPSHOT_OPTIONS),
    }));
  }

  async count(query: QuerySpec): Promise<number> {
    const snapshot = await getCountFromServer(this.#query(query));

    return snapshot.data().count;
  }

  async sum(query: QuerySpec, field: string): Promise<number> {
    const snapshot = await getAggregateFromServer(this.#query(query), {
      value: webSum(field),
    });

    return snapshot.data().value;
  }

  async average(query: QuerySpec, field: string): Promise<number | null> {
    const snapshot = await getAggregateFromServer(this.#query(query), {
      value: webAverage(field),
    });

    return snapshot.data().value;
  }

  onSnapshotDoc(path: string, observer: DocObserver): Unsubscribe {
    return webOnSnapshot(
      webDoc(this.#fs, path),
      (snapshot) => observer.next(rawSnapshot(snapshot)),
      observer.error?.bind(observer),
    );
  }

  onSnapshotQuery(query: QuerySpec, observer: QueryObserver): Unsubscribe {
    return webOnSnapshot(
      this.#query(query),
      (snapshot) =>
        observer.next(
          snapshot.docs.map((doc) => ({
            id: doc.id,
            path: doc.ref.path,
            data: doc.data(SNAPSHOT_OPTIONS),
          })),
        ),
      observer.error?.bind(observer),
    );
  }

  docRef(path: string, def: CollectionDef): unknown {
    return webDoc(this.#fs, path).withConverter(this.#converter(def));
  }

  collectionRef(path: string, def: CollectionDef): unknown {
    return webCollection(this.#fs, path).withConverter(this.#converter(def));
  }

  queryRef(query: QuerySpec, def: CollectionDef): unknown {
    return this.#query(query).withConverter(this.#converter(def));
  }
}

function setOptions(options: WriteOptions | undefined): SetOptions {
  if (options?.mergeFields) {
    return { mergeFields: [...options.mergeFields] };
  }
  if (options?.merge) {
    return { merge: true };
  }

  return {};
}

// Document id reference translates to SDK documentId field path
function fieldRef(field: FieldRef): string | WebFieldPath {
  return typeof field === "string" ? field : webDocumentId();
}

function rawSnapshot(snapshot: DocumentSnapshot): RawSnapshot | null {
  const data = snapshot.data(SNAPSHOT_OPTIONS);

  return data === undefined
    ? null
    : {
        id: snapshot.id,
        path: snapshot.ref.path,
        data,
      };
}
