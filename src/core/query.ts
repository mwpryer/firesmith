import type { StandardSchemaV1 } from "@standard-schema/spec";

import { readSnapshot } from "@/core/coerce";
import type {
  Constraint,
  Driver,
  FieldRef,
  Filter,
  QuerySpec,
  Unsubscribe,
} from "@/core/driver";
import type { DocumentIdRef } from "@/core/firestore";
import type {
  ArrayElement,
  CollectionDef,
  Doc,
  FieldPath,
  InferOutput,
  NumericFieldPath,
  OrderByDirection,
  ValueAtPath,
  WhereFilterOp,
} from "@/core/types";

// where() and orderBy() field typing, dotted paths reach into nested maps
export type WhereField<S extends StandardSchemaV1> = FieldPath<InferOutput<S>>;
// Exclude undefined only, null is queryable
export type WhereValue<
  S extends StandardSchemaV1,
  K extends WhereField<S>,
> = Exclude<ValueAtPath<InferOutput<S>, K>, undefined>;

// sum() and average() field typing, numeric dotted paths only
export type NumericField<S extends StandardSchemaV1> = NumericFieldPath<
  InferOutput<S>
>;

export type OrderField<S extends StandardSchemaV1> =
  | WhereField<S>
  | DocumentIdRef;

// Document id values are plain strings
export type OrderValue<S extends StandardSchemaV1, F> =
  F extends WhereField<S> ? WhereValue<S, F> : string;

// Document id is a string, never an array
export type WhereOp<F> = F extends DocumentIdRef
  ? Exclude<WhereFilterOp, "array-contains" | "array-contains-any">
  : WhereFilterOp;

export type WhereOperand<V, Op extends WhereFilterOp> = Op extends
  | "in"
  | "not-in"
  ? ReadonlyArray<V>
  : Op extends "array-contains"
    ? ArrayElement<V>
    : Op extends "array-contains-any"
      ? ReadonlyArray<ArrayElement<V>>
      : V;

export interface FilterBuilder<S extends StandardSchemaV1> {
  where<F extends WhereField<S> | DocumentIdRef, Op extends WhereOp<F>>(
    field: F,
    op: Op,
    value: WhereOperand<OrderValue<S, F>, Op>,
  ): Filter;
  or(...filters: ReadonlyArray<Filter>): Filter;
  and(...filters: ReadonlyArray<Filter>): Filter;
}

type WhereArgs<S extends StandardSchemaV1> =
  | [field: FieldRef, op: WhereFilterOp, value: unknown]
  | [build: (filters: FilterBuilder<S>) => Filter];

const filterBuilder = {
  where: (field: FieldRef, op: WhereFilterOp, value: unknown): Filter => ({
    type: "where",
    field,
    op,
    value,
  }),
  or: (...filters: ReadonlyArray<Filter>): Filter => ({
    type: "or",
    filters,
  }),
  and: (...filters: ReadonlyArray<Filter>): Filter => ({
    type: "and",
    filters,
  }),
};

function buildFilter<S extends StandardSchemaV1>(
  args: WhereArgs<S>,
): Constraint {
  return {
    type: "filter",
    filter:
      args.length === 1
        ? args[0](filterBuilder)
        : {
            type: "where",
            field: args[0],
            op: args[1],
            value: args[2],
          },
  };
}

// SDK takes fewer cursor values than orderBy fields, never none
type Prefix<T extends readonly unknown[]> = T extends readonly [
  ...infer Head,
  unknown,
]
  ? Prefix<Head> | T
  : never;

// Cursor values typed against the orderBy chain, in order
export type CursorValues<
  S extends StandardSchemaV1,
  O extends ReadonlyArray<OrderField<S>>,
> = Prefix<{ [I in keyof O]: OrderValue<S, O[I]> }>;

// Document cursors need documentId() in the chain so the position is unique
export type DocCursor<
  S extends StandardSchemaV1,
  O extends ReadonlyArray<OrderField<S>>,
> = DocumentIdRef extends O[number] ? Doc<S> : never;

export type QuerySnapshotObserver<S extends StandardSchemaV1> =
  | ((docs: Array<Doc<S>>) => void)
  | {
      next: (docs: Array<Doc<S>>) => void;
      error?: (error: unknown) => void;
    };

function appendConstraint(query: QuerySpec, constraint: Constraint): QuerySpec {
  return {
    source: query.source,
    constraints: [...query.constraints, constraint],
  };
}

// O is the orderBy chain so far, it types the cursors once ordered
export class Query<
  S extends StandardSchemaV1,
  O extends ReadonlyArray<OrderField<S>> = [],
> {
  protected readonly driver: Driver;
  protected readonly def: CollectionDef<S>;
  protected readonly spec: QuerySpec;

  constructor(driver: Driver, def: CollectionDef<S>, spec: QuerySpec) {
    this.driver = driver;
    this.def = def;
    this.spec = spec;
  }

  where(build: (filters: FilterBuilder<S>) => Filter): Query<S, O>;
  where<F extends WhereField<S> | DocumentIdRef, Op extends WhereOp<F>>(
    field: F,
    op: Op,
    value: WhereOperand<OrderValue<S, F>, Op>,
  ): Query<S, O>;
  where(...args: WhereArgs<S>): Query<S, O> {
    return new Query(
      this.driver,
      this.def,
      appendConstraint(this.spec, buildFilter(args)),
    );
  }

  orderBy<F extends OrderField<S>>(
    field: F,
    direction: OrderByDirection = "asc",
  ): OrderedQuery<S, [...O, F]> {
    return new OrderedQuery<S, [...O, F]>(
      this.driver,
      this.def,
      appendConstraint(this.spec, {
        type: "orderBy",
        field,
        direction,
      }),
    );
  }

  limit(limit: number): Query<S, O> {
    return new Query<S, O>(
      this.driver,
      this.def,
      appendConstraint(this.spec, {
        type: "limit",
        limit,
      }),
    );
  }

  async get(): Promise<Array<Doc<S>>> {
    const snapshots = await this.driver.query(this.spec);

    return snapshots.map((snapshot) => readSnapshot(this.def, snapshot));
  }

  count(): Promise<number> {
    return this.driver.count(this.spec);
  }

  sum(field: NumericField<S>): Promise<number> {
    return this.driver.sum(this.spec, field);
  }

  average(field: NumericField<S>): Promise<number | null> {
    return this.driver.average(this.spec, field);
  }

  onSnapshot(observer: QuerySnapshotObserver<S>): Unsubscribe {
    const next =
      typeof observer === "function" ? observer : observer.next.bind(observer);
    const onError =
      typeof observer === "function"
        ? undefined
        : observer.error?.bind(observer);

    return this.driver.onSnapshotQuery(this.spec, {
      next: (snapshots) =>
        next(snapshots.map((snapshot) => readSnapshot(this.def, snapshot))),
      ...(onError && { error: onError }),
    });
  }

  // Raw query with the coercing converter attached
  get ref(): unknown {
    return this.driver.queryRef(this.spec, this.def);
  }
}

export class OrderedQuery<
  S extends StandardSchemaV1,
  O extends ReadonlyArray<OrderField<S>>,
> extends Query<S, O> {
  #append(constraint: Constraint): OrderedQuery<S, O> {
    return new OrderedQuery(
      this.driver,
      this.def,
      appendConstraint(this.spec, constraint),
    );
  }

  // Values at each orderBy field of a returned document
  #docValues(doc: Doc<S>): Array<unknown> {
    return this.spec.constraints.flatMap((constraint) => {
      if (constraint.type !== "orderBy") {
        return [];
      }
      if (typeof constraint.field !== "string") {
        return ["collectionGroup" in this.spec.source ? doc.meta.path : doc.id];
      }

      return [
        constraint.field
          .split(".")
          .reduce<unknown>(
            (value, key) => (value as Record<string, unknown>)[key],
            doc,
          ),
      ];
    });
  }

  override where(
    build: (filters: FilterBuilder<S>) => Filter,
  ): OrderedQuery<S, O>;
  override where<
    F extends WhereField<S> | DocumentIdRef,
    Op extends WhereOp<F>,
  >(
    field: F,
    op: Op,
    value: WhereOperand<OrderValue<S, F>, Op>,
  ): OrderedQuery<S, O>;
  override where(...args: WhereArgs<S>): OrderedQuery<S, O> {
    return new OrderedQuery(
      this.driver,
      this.def,
      appendConstraint(this.spec, buildFilter(args)),
    );
  }

  override limit(limit: number): OrderedQuery<S, O> {
    return this.#append({
      type: "limit",
      limit,
    });
  }

  startAt(...values: CursorValues<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "startAt",
      values,
    });
  }

  startAfter(...values: CursorValues<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "startAfter",
      values,
    });
  }

  endAt(...values: CursorValues<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "endAt",
      values,
    });
  }

  endBefore(...values: CursorValues<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "endBefore",
      values,
    });
  }

  startAtDoc(doc: DocCursor<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "startAt",
      values: this.#docValues(doc),
    });
  }

  startAfterDoc(doc: DocCursor<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "startAfter",
      values: this.#docValues(doc),
    });
  }

  endAtDoc(doc: DocCursor<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "endAt",
      values: this.#docValues(doc),
    });
  }

  endBeforeDoc(doc: DocCursor<S, O>): OrderedQuery<S, O> {
    return this.#append({
      type: "endBefore",
      values: this.#docValues(doc),
    });
  }
}
