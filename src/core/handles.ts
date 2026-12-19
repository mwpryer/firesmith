import type { StandardSchemaV1 } from "@standard-schema/spec";

import { readSnapshot } from "@/core/coerce";
import type { Driver, Unsubscribe, WriteOp, WriteOptions } from "@/core/driver";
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

// Both SDKs commit a single write as a batch of one
async function write(driver: Driver, op: WriteOp): Promise<void> {
  const batch = driver.batch();
  batch.write(op);
  await batch.commit();
}

export class CollectionHandle<S extends StandardSchemaV1> extends Query<S> {
  readonly #path: string;

  constructor(driver: Driver, def: CollectionDef<S>, path: string) {
    super(driver, def, {
      source: { collection: path },
      constraints: [],
    });
    this.#path = path;
  }

  doc(id: string): DocumentHandle<S> {
    return new DocumentHandle(this.driver, this.def, this.#path, id);
  }

  override get(): Promise<Array<Doc<S>>>;
  override get(id: string): Promise<Doc<S> | null>;
  override get(
    ...args: [] | [id: string]
  ): Promise<Array<Doc<S>> | Doc<S> | null> {
    return args.length === 0 ? super.get() : this.doc(args[0]).get();
  }

  set<D extends WithFieldValue<InferOutput<S>>>(
    id: string,
    data: Exact<D, InferOutput<S>>,
  ): Promise<void>;
  set<D extends UpdateData<InferOutput<S>>>(
    id: string,
    data: Exact<D, InferOutput<S>>,
    options: MergeOptions<InferOutput<S>>,
  ): Promise<void>;
  set(id: string, data: unknown, options?: WriteOptions): Promise<void> {
    return write(this.driver, {
      type: "set",
      path: `${this.#path}/${id}`,
      data,
      options,
    });
  }

  update<D extends UpdatePaths<InferOutput<S>>>(
    id: string,
    data: ExactPaths<D, InferOutput<S>>,
  ): Promise<void> {
    return this.doc(id).update(data);
  }

  add<D extends WithFieldValue<InferOutput<S>>>(
    data: Exact<D, InferOutput<S>>,
  ): Promise<string> {
    return this.driver.add(this.#path, data);
  }

  delete(id: string): Promise<void> {
    return this.doc(id).delete();
  }

  // Raw ref with the coercing converter attached
  override get ref(): unknown {
    return this.driver.collectionRef(this.#path, this.def);
  }
}

export type DocSnapshotObserver<S extends StandardSchemaV1> =
  | ((doc: Doc<S> | null) => void)
  | {
      next: (doc: Doc<S> | null) => void;
      error?: (error: unknown) => void;
    };

export class DocumentHandle<S extends StandardSchemaV1> {
  readonly #driver: Driver;
  readonly def: CollectionDef<S>;
  readonly id: string;
  readonly path: string;

  constructor(
    driver: Driver,
    def: CollectionDef<S>,
    collectionPath: string,
    id: string,
  ) {
    this.#driver = driver;
    this.def = def;
    this.id = id;
    this.path = `${collectionPath}/${id}`;
  }

  collection<C extends StandardSchemaV1>(
    def: CollectionDef<C>,
  ): CollectionHandle<C> {
    return new CollectionHandle(this.#driver, def, `${this.path}/${def.name}`);
  }

  async get(): Promise<Doc<S> | null> {
    const snapshot = await this.#driver.get(this.path);

    return snapshot && readSnapshot(this.def, snapshot);
  }

  set<D extends WithFieldValue<InferOutput<S>>>(
    data: Exact<D, InferOutput<S>>,
  ): Promise<void>;
  set<D extends UpdateData<InferOutput<S>>>(
    data: Exact<D, InferOutput<S>>,
    options: MergeOptions<InferOutput<S>>,
  ): Promise<void>;
  set(data: unknown, options?: WriteOptions): Promise<void> {
    return write(this.#driver, {
      type: "set",
      path: this.path,
      data,
      options,
    });
  }

  update<D extends UpdatePaths<InferOutput<S>>>(
    data: ExactPaths<D, InferOutput<S>>,
  ): Promise<void> {
    return write(this.#driver, {
      type: "update",
      path: this.path,
      data,
    });
  }

  delete(): Promise<void> {
    return write(this.#driver, {
      type: "delete",
      path: this.path,
    });
  }

  onSnapshot(observer: DocSnapshotObserver<S>): Unsubscribe {
    const next =
      typeof observer === "function" ? observer : observer.next.bind(observer);
    const onError =
      typeof observer === "function"
        ? undefined
        : observer.error?.bind(observer);

    return this.#driver.onSnapshotDoc(this.path, {
      next: (snapshot) => next(snapshot && readSnapshot(this.def, snapshot)),
      ...(onError && { error: onError }),
    });
  }

  // Raw ref with the coercing converter attached
  get ref(): unknown {
    return this.#driver.docRef(this.path, this.def);
  }
}
