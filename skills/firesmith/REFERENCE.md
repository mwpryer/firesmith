# firesmith reference

Full usage reference for the `firesmith` surface. All snippets assume a `db` from `createDatabase` and defs like:

```ts
import { collection } from "firesmith";
import * as z from "zod";

const posts = collection(
  "posts",
  z.object({
    title: z.string(),
    likes: z.number(),
    tags: z.array(z.string()),
    createdAt: z.date(),
    stats: z
      .object({ views: z.number(), pinned: z.boolean().optional() })
      .optional(),
  }),
);
```

## Reads

```ts
// Doc | null
const post = await db.collection(posts).get("hello");
// same, via document handle
const same = await db.collection(posts).doc("hello").get();
// Doc[], every document in the collection
const all = await db.collection(posts).get();
```

`Doc<S> = InferOutput<S> & { id: string; meta: { path: string } }`. `id` is the document id and `meta.path` its full path, for example `users/john/posts/p1`. Both are merged in on read and never stored.

## Writes

```ts
// Full write, every field required
await db
  .collection(posts)
  .set("hello", { title: "Hello", likes: 0, tags: [], createdAt: new Date() });

// Merge, partial and typed
await db.collection(posts).set("hello", { likes: 10 }, { merge: true });

// Merge only listed fields
await db
  .collection(posts)
  .set("hello", { likes: 10, title: "ignored" }, { mergeFields: ["likes"] });

// Update, partial with dotted paths and sentinels
await db.collection(posts).update("hello", { likes: increment(1) });

// Auto-id insert, returns the new id
const id = await db
  .collection(posts)
  .add({ title: "Second", likes: 0, tags: [], createdAt: new Date() });

await db.collection(posts).delete(id);
```

Every write checks its keys against the schema, nested maps and array elements included, even when the data comes from a variable, so a stray field such as a spread form object fails to compile instead of being stored. A generic helper such as `save<T extends User>(data: T)` cannot pass `T` to a write, since `T` may carry extra keys.

Every write also exists on a document handle: `db.collection(posts).doc("hello").set(...) / .update(...) / .delete()`.

## Sentinels

Import from `firesmith`, never an SDK `FieldValue`: a schema shared by both SDKs can name neither one's class, so each driver translates the sentinel at write time. Each is constrained at compile time to the field types it fits:

| Sentinel            | Valid on                                                  |
| ------------------- | --------------------------------------------------------- |
| `increment(n)`      | `number` fields                                           |
| `serverTimestamp()` | `Date` or `Timestamp` fields                              |
| `arrayUnion(...v)`  | matching array fields                                     |
| `arrayRemove(...v)` | matching array fields                                     |
| `deleteField()`     | optional fields and record entries, update or merge `set` |

Full `set` / `add` accept sentinels per field but not `deleteField` because a full write cannot delete a field. Firestore rejects a sentinel inside an array. `firesmith` forwards that as the SDK's own error.

## Nested updates

`update` takes dotted-path keys through nested maps, each value typed to that path:

```ts
// siblings kept
await db.collection(posts).update("hello", { "stats.views": increment(1) });
// whole map replaced
await db.collection(posts).update("hello", { stats: { views: 0 } });
```

Dotted keys are field-path notation in `update` only. In a merge `set`, Firestore stores `"stats.views"` as a literal field name, so nest an object instead: `set(id, { stats: { views: 0 } }, { merge: true })`.

Merge `set` accepts recursively partial maps with `merge: true` or `mergeFields`, on document handles, transactions and batches. Nested fields accept type-compatible sentinels, including `deleteField()` on optional fields. Array elements and atomic values such as dates stay complete. Whole-map `update` values require every required child because they replace the map.

```ts
await db
  .collection(posts)
  .set("hello", { stats: { pinned: deleteField() } }, { merge: true });
```

## Queries

A collection is itself a query, and every builder step returns a new one, so a base query is reusable. `.get()` returns `Doc[]`. Cursor methods exist only once the query has an `orderBy`.

```ts
import { documentId } from "firesmith";

const base = db.collection(posts).where("likes", ">=", 10);
const top = await base.orderBy("likes", "desc").limit(10).get();

// Cursor from the previous page's last document
const byTitle = db.collection(posts).orderBy("title").orderBy(documentId());
const firstPage = await byTitle.limit(10).get();
const last = firstPage.at(-1);
if (last) {
  const nextPage = await byTitle.startAfterDoc(last).limit(10).get();
}
// also startAtDoc / endAtDoc / endBeforeDoc

// Or values typed against the orderBy chain, any non-empty prefix of it
const fromTitle = await byTitle.startAt("M").get();
// also startAfter / endAt / endBefore

// Aggregations, typed to numeric fields
const n = await base.count();
const total = await db.collection(posts).sum("likes");
// number | null, null over empty match
const mean = await db.collection(posts).average("likes");
```

For pagination, order by `documentId()` after the sort field and pass the last document to `startAfterDoc`. The `*Doc` cursors compile only when the chain includes `documentId()`, since a cursor with only the title skips remaining documents with that title. In a collection-group query the `documentId()` cursor value is `last.meta.path`.

Operator typing: `in` / `not-in` take an array, `array-contains` an element, `array-contains-any` an array of elements, comparison operators the field's type. Dotted paths reach into nested maps (`where("stats.views", ">", 100)`) and stop at arrays and timestamps (query those as whole values: `where("tags", "array-contains", "vip")`, never `"tags.0"`).

Chained `where` calls are ANDed. For a disjunction, pass `where` a function that builds the filter from typed `or`, `and` and `where`:

```ts
const found = await db
  .collection(posts)
  .where(({ or, where }) =>
    or(where("likes", ">=", 100), where("title", "==", "Hello")),
  )
  .get();
```

### Query by document id

The id is not a schema field; target it with `documentId()`. Id values are plain strings:

```ts
import { documentId } from "firesmith";

const some = await db
  .collection(posts)
  .where(documentId(), "in", ["a", "b"])
  .get();
// id tiebreak
const stable = await db
  .collection(posts)
  .orderBy("likes")
  .orderBy(documentId())
  .get();
```

## Live updates

`onSnapshot` takes a callback or an observer `{ next, error }` and returns an unsubscribe function:

```ts
const unsub = db
  .collection(posts)
  .where("likes", ">=", 10)
  .onSnapshot((docs) => {
    // Doc[]
  });
db.collection(posts)
  .doc("hello")
  .onSnapshot({
    next: (doc) => {
      // Doc | null
    },
    error: (err) => {
      // network or permission error
    },
  });
```

On web, a pending `serverTimestamp()` in a latency-compensated snapshot reads as an estimated `Date` (not `null`), keeping the schema type. Admin always reads committed data.

## Subcollections and collection groups

A def is unbound, so the same value works at any depth:

```ts
const comments = collection(
  "comments",
  z.object({ text: z.string(), createdAt: z.date() }),
);

await db
  .collection(posts)
  .doc("hello")
  .collection(comments)
  .set("c1", { text: "Hi", createdAt: new Date() });

// Every "comments" collection regardless of parent
const recent = await db
  .collectionGroup(comments)
  .orderBy("createdAt", "desc")
  .limit(20)
  .get();
```

## Transactions

A transaction reads and writes document handles, as in the SDKs. Reads are async and must precede writes; writes return `void`, buffer synchronously, and commit at the end (no `await` on writes). The callback may retry, so keep it side-effect free.

```ts
// options optional, Firestore defaults to 5
await db.runTransaction(
  async (tx) => {
    const hello = db.collection(posts).doc("hello");
    const post = await tx.get(hello);
    if (!post) return;
    tx.update(hello, { likes: post.likes + 1 });
  },
  { maxAttempts: 3 },
);
```

For reads `firesmith` doesn't wrap, such as an admin query, see the escape hatch below.

## Batched writes

Blind atomic writes without transaction retry/contention cost (and they work offline on web). Write-only: no `get` (a batch never reads) and no `add` (nothing returns an id before commit). Writes take document handles and are coerced and typed as on a document handle.

```ts
const batch = db.batch();
batch.update(db.collection(posts).doc("hello"), { likes: increment(1) });
batch.delete(db.collection(posts).doc("old-draft"));
await batch.commit();
```

## Timestamps, raw fields

Schemas speak `Date`; the boundary coerces `Date` to `Timestamp` on write and back on read, deeply. `Date` is millisecond precision, but each returned `Date` remembers its exact timestamp, so writing it back or passing it as a cursor keeps full precision. A copy, such as `new Date(date)` or a date parsed from JSON, truncates to milliseconds, so as a cursor on a `serverTimestamp()` field it repeats the last document. For full precision through copies, or to paginate through an API that sends cursors as JSON, list the field in `raw`, dotted field paths checked against the schema:

```ts
import { collection, isTimestampLike, type Timestamp } from "firesmith";

const events = collection(
  "events",
  z.object({ name: z.string(), at: z.custom<Timestamp>(isTimestampLike) }),
  // dotted paths returned uncoerced on read, whole subtree
  { raw: ["at"] },
);
```

`raw` works for any field, not only timestamps (e.g. keep SDK `Bytes` instead of `Uint8Array`).

## Bytes

Schemas speak `Uint8Array`; coerced to web `Bytes` on write (admin takes it as-is) and back to a plain `Uint8Array` on read. Lossless.

```ts
const files = collection("files", z.object({ blob: z.custom<Uint8Array>() }));
await db.collection(files).set("f", { blob: new Uint8Array([1, 2, 3]) });
```

## Neutral value types

`Timestamp`, `GeoPoint`, `DocumentReference`, `VectorValue` are structural interfaces exported from `firesmith`, so a schema names them without importing an SDK. Only timestamps and bytes are coerced; the rest round-trip as the SDK class instance.

```ts
import { type GeoPoint } from "firesmith";
const places = collection("places", z.object({ at: z.custom<GeoPoint>() }));
```

## Escape hatch: `.ref`

Every collection, document, and query handle exposes `.ref`, the raw SDK ref with the coercing converter attached, so unwrapped SDK calls still coerce where the SDK invokes the converter. `.ref` is typed `unknown`; use the entrypoint's typed helpers instead of casting. They type the ref to the schema's fields. The type leaves out `id` and `meta`, but a read through the converter still adds both at runtime:

```ts
import { docRef, collectionRef, queryRef } from "firesmith/admin";

// DocumentReference<InferOutput<S>>
const ref = docRef(db.collection(posts).doc("hello"));
await ref.set({ title: "Hello", likes: 0, tags: [], createdAt: new Date() });
const unsub = ref.onSnapshot((snap) => {
  // still coerced, InferOutput<S> | undefined, plus untyped id and meta
  const post = snap.data();
});
```

Web refs have no methods, so pass the ref to the SDK's free function instead:

```ts
import { onSnapshot } from "firebase/firestore";
import { docRef } from "firesmith/web";

const ref = docRef(db.collection(posts).doc("hello"));
const unsub = onSnapshot(ref, (snap) => snap.data());
```

A transaction has a `.ref` too: the SDK's own transaction, typed by `transactionRef(tx)`. Use it for a read `firesmith` doesn't wrap while the rest of the transaction stays typed. Admin can read a query inside a transaction, web only documents:

```ts
import { queryRef, transactionRef } from "firesmith/admin";

await db.runTransaction(async (tx) => {
  const drafts = db.collection(posts).where("likes", "==", 0);
  const snap = await transactionRef(tx).get(queryRef(drafts));
  for (const post of snap.docs) {
    tx.delete(db.collection(posts).doc(post.id));
  }
});
```

Firestore runs no converter for `updateDoc` / `ref.update(...)`, so a raw update through `.ref` skips coercion entirely (pass native values). The typed `.update(...)` and merge `set` still coerce.

## Errors

`FiresmithError` covers only `firesmith`'s own failures (e.g. an unknown sentinel). Firestore, network, and permission errors propagate untouched, and `firesmith` polices neither ids nor write/query shapes, so an invalid shape surfaces as the SDK's own error.

## Gotchas

- Never declare `id` or `meta` in a schema; `collection()` rejects both at compile time. It also rejects a root schema with an index signature (`z.looseObject`, `z.record`), so put dynamic keys under a field.
- No runtime validation, ever. Drifted documents come back typed as valid; validate on read yourself where it matters.
- Schemas must describe a Firestore-storable object (no directly nested arrays); `firesmith` does not police this, the SDK errors at write time.
- Transaction and batch writes take no `await`; a forgotten one still enqueues, deliberately.
- `deleteField()` compiles only on optional fields and record entries, and only in `update` (and merge `set` field values).
- `average()` is `null` over an empty match; `sum()` is `0`.
- Cursor values are typed against the `orderBy` chain; pass a document to the `*Doc` cursors, never to `startAfter`.
- Admin-only SDK features (`create`, `getAll`, `BulkWriter`, preconditions, query reads in a transaction) are off the neutral surface; reach them via `.ref`.
