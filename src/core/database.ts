import type { StandardSchemaV1 } from "@standard-schema/spec";

import { readSnapshot } from "@/core/coerce";
import type {
  BatchDriver,
  Driver,
  TransactionOptions,
  TxDriver,
  WriteOp,
  WriteOptions,
} from "@/core/driver";
import { CollectionHandle, type DocumentHandle } from "@/core/handles";
import { Query } from "@/core/query";
import type {
  CollectionDef,
  Doc,
  Exact,
  ExactPaths,
  InferOutput,
  MergeOptions,
  UpdateData,
  UpdatePaths,
  WithFieldValue,
} from "@/core/types";

// Sync writes so a forgotten await still enqueues before commit
class BufferedWrites {
  readonly #write: (op: WriteOp) => void;

  constructor(write: (op: WriteOp) => void) {
    this.#write = write;
  }

  set<S extends StandardSchemaV1, D extends WithFieldValue<InferOutput<S>>>(
    doc: DocumentHandle<S>,
    data: Exact<D, InferOutput<S>>,
  ): void;
  set<S extends StandardSchemaV1, D extends UpdateData<InferOutput<S>>>(
    doc: DocumentHandle<S>,
    data: Exact<D, InferOutput<S>>,
    options: MergeOptions<InferOutput<S>>,
  ): void;
  set(
    doc: DocumentHandle<StandardSchemaV1>,
    data: unknown,
    options?: WriteOptions,
  ): void {
    this.#write({
      type: "set",
      path: doc.path,
      data,
      options,
    });
  }

  update<S extends StandardSchemaV1, D extends UpdatePaths<InferOutput<S>>>(
    doc: DocumentHandle<S>,
    data: ExactPaths<D, InferOutput<S>>,
  ): void {
    this.#write({
      type: "update",
      path: doc.path,
      data,
    });
  }

  delete<S extends StandardSchemaV1>(doc: DocumentHandle<S>): void {
    this.#write({
      type: "delete",
      path: doc.path,
    });
  }
}

export class Transaction extends BufferedWrites {
  readonly #tx: TxDriver;

  constructor(tx: TxDriver) {
    super((op) => tx.write(op));
    this.#tx = tx;
  }

  // Raw SDK transaction
  get ref(): unknown {
    return this.#tx.ref;
  }

  async get<S extends StandardSchemaV1>(
    doc: DocumentHandle<S>,
  ): Promise<Doc<S> | null> {
    const snapshot = await this.#tx.get(doc.path);

    return snapshot && readSnapshot(doc.def, snapshot);
  }
}

export class Batch extends BufferedWrites {
  readonly #batch: BatchDriver;

  constructor(batch: BatchDriver) {
    super((op) => batch.write(op));
    this.#batch = batch;
  }

  commit(): Promise<void> {
    return this.#batch.commit();
  }
}

export class Database {
  readonly #driver: Driver;

  constructor(driver: Driver) {
    this.#driver = driver;
  }

  collection<S extends StandardSchemaV1>(
    def: CollectionDef<S>,
  ): CollectionHandle<S> {
    return new CollectionHandle(this.#driver, def, def.name);
  }

  // Cross-parent query over every collection sharing this id
  collectionGroup<S extends StandardSchemaV1>(def: CollectionDef<S>): Query<S> {
    return new Query(this.#driver, def, {
      source: { collectionGroup: def.name },
      constraints: [],
    });
  }

  runTransaction<T>(
    fn: (tx: Transaction) => Promise<T>,
    options?: TransactionOptions,
  ): Promise<T> {
    return this.#driver.runTransaction(
      (tx) => fn(new Transaction(tx)),
      options,
    );
  }

  batch(): Batch {
    return new Batch(this.#driver.batch());
  }
}
