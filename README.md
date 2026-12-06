<p align="center">
  <img src="assets/firesmith.png" alt="firesmith" width="192">
</p>

<h1 align="center">firesmith</h1>

<p align="center">Type-safe Firestore from one schema, on both SDKs.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/firesmith"><img src="https://img.shields.io/npm/v/firesmith" alt="npm version"></a>
  <a href="skills/firesmith/SKILL.md"><img src="https://img.shields.io/badge/agent-ready-brightgreen" alt="agent-ready"></a>
  <a href="https://github.com/mwpryer/firesmith/stargazers"><img src="https://img.shields.io/github/stars/mwpryer/firesmith" alt="GitHub stars"></a>
</p>

`firesmith` is a thin TypeScript wrapper over both Firestore SDKs, `firebase-admin` on the server and `firebase` on the web. You define each collection once, with a schema from any [Standard Schema](https://standardschema.dev) validator such as Zod, Valibot or ArkType. Reads, writes and queries take their types from that schema. Underneath it is still plain Firestore.

## Why

With the plain SDK, a misspelt field or a wrong value type compiles, then returns no documents or stores bad data. `firesmith` checks every read, write and query against your schema, so those mistakes fail to compile.

```ts
import { collection, increment } from "firesmith";
import * as z from "zod";

const posts = collection(
  "posts",
  z.object({ title: z.string(), likes: z.number(), createdAt: z.date() }),
);

// { id; title; likes; createdAt: Date; meta: { path } } | null
const post = await db.collection(posts).get("hello-world");

// @ts-expect-error "liks" is not a field
db.collection(posts).where("liks", ">=", 10);
// @ts-expect-error likes is a number
db.collection(posts).where("likes", ">=", "ten");
// @ts-expect-error likes is a number
await db.collection(posts).update("hello-world", { likes: "10" });
// @ts-expect-error increment fits number fields only
await db.collection(posts).update("hello-world", { title: increment(1) });
```

The SDKs' own typing is `withConverter`: a converter you write by hand, once per model and once per SDK.

## Install

```sh
npm install firesmith

# Server
npm install firebase-admin
# Web
npm install firebase
```

## Quick start

```ts
import { collection, increment } from "firesmith";
import { createDatabase } from "firesmith/admin";
import { getFirestore } from "firebase-admin/firestore";
import * as z from "zod";

const posts = collection(
  "posts",
  z.object({
    title: z.string(),
    likes: z.number(),
    createdAt: z.date(),
  }),
);

const db = createDatabase(getFirestore());

await db.collection(posts).set("hello-world", {
  title: "Hello world",
  likes: 0,
  createdAt: new Date(),
});

// Doc | null, createdAt is a Date
const post = await db.collection(posts).get("hello-world");

await db.collection(posts).update("hello-world", { likes: increment(1) });

// Doc[], fields checked against the schema
const popular = await db
  .collection(posts)
  .where("likes", ">=", 10)
  .orderBy("likes", "desc")
  .limit(10)
  .get();
```

On the web, import `createDatabase` from `firesmith/web` and pass it the modular SDK's `getFirestore(app)`. The rest of the code is the same.

A collection definition is a plain value with no database binding. Keep definitions in a module that imports only `firesmith`, and the server and the browser can share it.

## Differences from the SDK

`firesmith` forwards every call to the SDK. It differs in five small ways:

- A `Timestamp` reads back as a `Date` and SDK bytes as a `Uint8Array`, through nested maps and arrays. Writes convert them back.
- Every document you read carries its `id` and `meta.path`. Neither is stored, and a schema cannot declare a top-level `id` or `meta` field.
- A missing document reads as `null`.
- `increment`, `serverTimestamp`, `arrayUnion`, `arrayRemove` and `deleteField` are `firesmith`'s own, each limited to the field types it fits. A write translates them to the SDK's `FieldValue`.
- On the web SDK, a pending `serverTimestamp()` reads as an estimated `Date` instead of `null`.

Everything else is the SDK's. `firesmith` takes the Firestore instance you already configured, so security rules, indexes, offline persistence, retries and transaction semantics behave as they do without it. Firestore, network and permission errors reach you unwrapped.

`firesmith` stores nothing of its own in a document, so documents written through it are ordinary Firestore documents. You can adopt it one collection at a time and remove it without a migration.

### Escape hatch

Collection, document and query handles expose `.ref`, the SDK's own ref with the same conversions attached. Use it for anything `firesmith` does not wrap, such as `or()` filters, `docChanges()` or vector search. `docRef`, `collectionRef` and `queryRef` return it typed to your schema.

```ts
import { getDocs, or, query, where } from "firebase/firestore";
import { collectionRef } from "firesmith/web";

const ref = collectionRef(db.collection(posts));
const snap = await getDocs(
  query(ref, or(where("likes", ">=", 100), where("title", "==", "Hello"))),
);
// Still converted, createdAt is a Date
const found = snap.docs.map((doc) => doc.data());
```

## Limits

`firesmith` never runs your schema, so it does not validate. A stored document that has drifted from the schema still comes back typed as valid. Where that matters, run the same schema on the result yourself.

It adds no relations, joins, cache or migrations.

A `Date` copied or parsed from JSON drops a `Timestamp`'s sub-millisecond precision, which makes a cursor on that field repeat a document. The [`raw` option](skills/firesmith/REFERENCE.md#timestamps-raw-fields) keeps the `Timestamp`.

## Tests

The test suite runs against the Firestore emulator on both SDKs, with no mocks. CI repeats it on the oldest supported version of each SDK. The type guarantees are tests too: a file of `@ts-expect-error` cases that must each fail to compile.

## Dependencies

`firesmith` has one dependency, `@standard-schema/spec`, which ships only types. Both Firebase SDKs are optional peer dependencies.

## Documentation

[REFERENCE.md](skills/firesmith/REFERENCE.md) is the full usage reference.

- [Reads](skills/firesmith/REFERENCE.md#reads) and [writes](skills/firesmith/REFERENCE.md#writes)
- [Sentinels](skills/firesmith/REFERENCE.md#sentinels) and [nested updates](skills/firesmith/REFERENCE.md#nested-updates)
- [Queries, cursors and aggregations](skills/firesmith/REFERENCE.md#queries)
- [Live updates](skills/firesmith/REFERENCE.md#live-updates)
- [Subcollections and collection groups](skills/firesmith/REFERENCE.md#subcollections-and-collection-groups)
- [Transactions](skills/firesmith/REFERENCE.md#transactions) and [batched writes](skills/firesmith/REFERENCE.md#batched-writes)
- [Timestamps and raw fields](skills/firesmith/REFERENCE.md#timestamps-raw-fields), [bytes](skills/firesmith/REFERENCE.md#bytes) and [other value types](skills/firesmith/REFERENCE.md#neutral-value-types)
- [The `.ref` escape hatch](skills/firesmith/REFERENCE.md#escape-hatch-ref)
- [Errors](skills/firesmith/REFERENCE.md#errors) and [gotchas](skills/firesmith/REFERENCE.md#gotchas)

## Agent skill

The reference is also an [agent skill](skills/firesmith/SKILL.md), so a coding agent reads the same documentation you do.

```sh
npx skills add mwpryer/firesmith
```
