import {
  AggregateField,
  FieldPath as AdminFieldPath,
  FieldValue as AdminFieldValue,
  Filter as AdminFilter,
  type DocumentSnapshot,
  type Firestore,
  type FirestoreDataConverter,
  type Query,
  type QueryDocumentSnapshot,
  type SetOptions,
  Timestamp as AdminTimestamp,
  type DocumentReference,
} from "firebase-admin/firestore";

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

// Shared shape of WriteBatch and Transaction, their union is not callable
interface Writer {
  set(ref: DocumentReference, data: DocumentData, options: SetOptions): unknown;
  update(ref: DocumentReference, data: DocumentData): unknown;
  delete(ref: DocumentReference): unknown;
}

// Driver for the firebase-admin OO method-based SDK
export class AdminDriver implements Driver {
  readonly #fs: Firestore;
  readonly #native: NativeAdapter;
  readonly #converters = new WeakMap<
    CollectionDef,
    FirestoreDataConverter<DocumentData>
  >();

  constructor(firestore: Firestore) {
    this.#fs = firestore;
    this.#native = {
      timestamp: (seconds, nanoseconds) =>
        new AdminTimestamp(seconds, nanoseconds),
      timestampFromDate: (date) => AdminTimestamp.fromDate(date),
      fieldValue: (sentinel) => this.#fieldValue(sentinel),
      // Admin serialises a Uint8Array as bytes, so hand it straight through
      bytesFromUint8Array: (bytes) => bytes,
    };
  }

  #fieldValue(sentinel: Sentinel): AdminFieldValue {
    if (sentinel instanceof ServerTimestampSentinel) {
      return AdminFieldValue.serverTimestamp();
    }
    if (sentinel instanceof IncrementSentinel) {
      return AdminFieldValue.increment(sentinel.by);
    }
    if (sentinel instanceof ArrayUnionSentinel) {
      return AdminFieldValue.arrayUnion(...this.#values(sentinel.values));
    }
    if (sentinel instanceof ArrayRemoveSentinel) {
      return AdminFieldValue.arrayRemove(...this.#values(sentinel.values));
    }
    if (sentinel instanceof DeleteFieldSentinel) {
      return AdminFieldValue.delete();
    }
    throw new FiresmithError("Unknown sentinel");
  }

  #values(values: readonly unknown[]): unknown[] {
    return values.map((value) => toNative(value, this.#native));
  }

  // SDK compares refs by converter identity, so each def keeps one
  #converter(def: CollectionDef): FirestoreDataConverter<DocumentData> {
    let converter = this.#converters.get(def);
    if (!converter) {
      converter = {
        toFirestore: (model) => toNativeData(model, this.#native),
        fromFirestore: (snapshot: QueryDocumentSnapshot) =>
          readSnapshot(def, {
            id: snapshot.id,
            path: snapshot.ref.path,
            data: snapshot.data(),
          }),
      };
      this.#converters.set(def, converter);
    }

    return converter;
  }

  #write(writer: Writer, op: WriteOp): void {
    const ref = this.#fs.doc(op.path);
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
    let query: Query =
      "collection" in source
        ? this.#fs.collection(source.collection)
        : this.#fs.collectionGroup(source.collectionGroup);
    // Admin rejects where() after a cursor, filters are ANDed so apply them first
    const filtersFirst = [
      ...constraints.filter((constraint) => constraint.type === "filter"),
      ...constraints.filter((constraint) => constraint.type !== "filter"),
    ];
    for (const constraint of filtersFirst) {
      query = this.#applyConstraint(query, constraint);
    }

    return query;
  }

  #applyConstraint(query: Query, constraint: Constraint): Query {
    switch (constraint.type) {
      case "filter":
        return query.where(this.#filter(constraint.filter));
      case "orderBy":
        return query.orderBy(fieldRef(constraint.field), constraint.direction);
      case "limit":
        return query.limit(constraint.limit);
      case "startAt":
        return query.startAt(...this.#values(constraint.values));
      case "startAfter":
        return query.startAfter(...this.#values(constraint.values));
      case "endAt":
        return query.endAt(...this.#values(constraint.values));
      case "endBefore":
        return query.endBefore(...this.#values(constraint.values));
    }
  }

  #filter(filter: Filter): AdminFilter {
    switch (filter.type) {
      case "where":
        return AdminFilter.where(
          fieldRef(filter.field),
          filter.op,
          toNative(filter.value, this.#native),
        );
      case "or":
        return AdminFilter.or(...filter.filters.map((f) => this.#filter(f)));
      case "and":
        return AdminFilter.and(...filter.filters.map((f) => this.#filter(f)));
    }
  }

  async get(path: string): Promise<RawSnapshot | null> {
    return rawSnapshot(await this.#fs.doc(path).get());
  }

  async add(collectionPath: string, data: unknown): Promise<string> {
    const ref = await this.#fs
      .collection(collectionPath)
      .add(toNativeData(data, this.#native));

    return ref.id;
  }

  batch(): BatchDriver {
    const batch = this.#fs.batch();

    return {
      write: (op) => this.#write(batch, op),
      commit: async () => {
        await batch.commit();
      },
    };
  }

  runTransaction<T>(
    fn: (tx: TxDriver) => Promise<T>,
    options?: TransactionOptions,
  ): Promise<T> {
    return this.#fs.runTransaction(
      (transaction) =>
        fn({
          ref: transaction,
          get: async (path) =>
            rawSnapshot(await transaction.get(this.#fs.doc(path))),
          write: (op) => this.#write(transaction, op),
        }),
      options,
    );
  }

  async query(query: QuerySpec): Promise<RawSnapshot[]> {
    const snapshot = await this.#query(query).get();

    return snapshot.docs.map((doc) => ({
      id: doc.id,
      path: doc.ref.path,
      data: doc.data(),
    }));
  }

  async count(query: QuerySpec): Promise<number> {
    const snapshot = await this.#query(query).count().get();

    return snapshot.data().count;
  }

  async sum(query: QuerySpec, field: string): Promise<number> {
    const snapshot = await this.#query(query)
      .aggregate({ value: AggregateField.sum(field) })
      .get();

    return snapshot.data().value;
  }

  async average(query: QuerySpec, field: string): Promise<number | null> {
    const snapshot = await this.#query(query)
      .aggregate({ value: AggregateField.average(field) })
      .get();

    return snapshot.data().value;
  }

  onSnapshotDoc(path: string, observer: DocObserver): Unsubscribe {
    return this.#fs
      .doc(path)
      .onSnapshot(
        (snapshot) => observer.next(rawSnapshot(snapshot)),
        observer.error?.bind(observer),
      );
  }

  onSnapshotQuery(query: QuerySpec, observer: QueryObserver): Unsubscribe {
    return this.#query(query).onSnapshot(
      (snapshot) =>
        observer.next(
          snapshot.docs.map((doc) => ({
            id: doc.id,
            path: doc.ref.path,
            data: doc.data(),
          })),
        ),
      observer.error?.bind(observer),
    );
  }

  docRef(path: string, def: CollectionDef): unknown {
    return this.#fs.doc(path).withConverter(this.#converter(def));
  }

  collectionRef(path: string, def: CollectionDef): unknown {
    return this.#fs.collection(path).withConverter(this.#converter(def));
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
function fieldRef(field: FieldRef): string | AdminFieldPath {
  return typeof field === "string" ? field : AdminFieldPath.documentId();
}

function rawSnapshot(snapshot: DocumentSnapshot): RawSnapshot | null {
  const data = snapshot.data();

  return data === undefined
    ? null
    : {
        id: snapshot.id,
        path: snapshot.ref.path,
        data,
      };
}
