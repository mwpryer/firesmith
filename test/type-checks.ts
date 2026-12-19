import type { Firestore as AdminFirestore } from "firebase-admin/firestore";
import { setDoc } from "firebase/firestore";
import * as z from "zod";

import { docRef as adminDocRef, queryRef as adminQueryRef } from "@/admin";
import type { Database } from "@/core/database";
import {
  arrayUnion,
  collection,
  deleteField,
  documentId,
  increment,
  serverTimestamp,
} from "@/index";
import type {
  CollectionDef,
  Doc,
  DocumentReference,
  Filter,
  GeoPoint,
  MergeOptions,
  VectorValue,
} from "@/index";
import { docRef as webDocRef } from "@/web";
import { places, posts, samplePlace, sampleUser, users } from "./support";

// Compile-time only, never executed, typecheck enforces every ts-expect-error

// Drivers share one Database type, a single surface covers admin and web
declare const db: Database;

function queryTypes(): void {
  const h = db.collection(users);
  // Valid field paths, values, and operators type-check
  void h.where("age", ">=", 18);
  void h.where("age", "in", [20, 40]);
  void h.where("tags", "array-contains", "tag1");
  void h.where("profile.bio", "==", "hi");
  void h.orderBy("createdAt", "desc");
  void h.orderBy("age");
  // @ts-expect-error unknown field is not a valid path
  void h.where("nope", "==", 1);
  // @ts-expect-error value type must match the field (age is a number)
  void h.where("age", "==", "old");
  // @ts-expect-error in takes an array of the field type
  void h.where("age", "in", 30);
  // @ts-expect-error array-contains element must match the array element type
  void h.where("tags", "array-contains", 1);
  // @ts-expect-error path stops at a primitive, cannot reach into it
  void h.where("name.length", "==", 1);
  // @ts-expect-error orderBy unknown field is not a valid path
  void h.orderBy("nope");
  // Document id queries are typed to id strings
  void h.where(documentId(), "in", ["a", "b"]);
  void h.where(documentId(), "==", "a");
  void h.orderBy(documentId());
  // @ts-expect-error document id value is a string, not a number
  void h.where(documentId(), "==", 1);
  // @ts-expect-error in takes an array of id strings
  void h.where(documentId(), "in", "a");
  // @ts-expect-error a document id is never an array
  void h.where(documentId(), "array-contains-any", []);
  // Aggregations are constrained to numeric field paths
  void h.sum("age");
  void h.average("age");
  // @ts-expect-error sum requires a numeric field, not a string
  void h.sum("name");
  // @ts-expect-error average requires a numeric field, not a date
  void h.average("createdAt");
  // @ts-expect-error unknown field is not a valid path
  void h.sum("nope");
  // @ts-expect-error undefined is not a queryable value
  void h.where("profile", "==", undefined);
}

function updateTypes(): void {
  const u = db.collection(users);
  // Sentinels are constrained to compatible fields
  // @ts-expect-error increment is not valid on a string field
  void u.update("john", { name: increment(1) });
  // @ts-expect-error serverTimestamp is not valid on a number field
  void u.update("john", { age: serverTimestamp() });
  // @ts-expect-error arrayUnion element type must match (number vs string)
  void u.update("john", { tags: arrayUnion(123) });
  // @ts-expect-error deleteField is not valid on a required field
  void u.update("john", { name: deleteField() });
  void u.update("john", {
    name: "John Doe",
    age: increment(1),
    tags: arrayUnion("tag2"),
    createdAt: serverTimestamp(),
  });
  // Dotted-path update keys are typed
  const p = db.collection(places);
  void p.update("p1", { "address.city": "London" });
  void p.update("p1", { "address.geo.lat": increment(1) });
  void p.update("p1", { "stats.lastVisit": serverTimestamp() });
  void p.update("p1", { "address.geo": { lat: 1, lng: 2 } });
  void p.update("p1", { "address.note": deleteField() });
  // @ts-expect-error whole-map updates require every required child
  void p.update("p1", { address: { city: "Leeds" } });
  // @ts-expect-error dotted whole-map updates also replace their children
  void p.update("p1", { "address.geo": { lat: 1 } });
  // A whole-map value carries nested sentinels, transforms reach inside maps
  void p.update("p1", {
    stats: { visits: increment(1), lastVisit: serverTimestamp() },
  });
  // @ts-expect-error unknown dotted path
  void p.update("p1", { "address.country": "UK" });
  // @ts-expect-error value type must match the path (lat is a number)
  void p.update("p1", { "address.geo.lat": "no" });
  // @ts-expect-error increment is not valid on a string path
  void p.update("p1", { "address.city": increment(1) });
  // @ts-expect-error path stops at a primitive, cannot reach into it
  void p.update("p1", { "name.first": "X" });
  // @ts-expect-error deleteField is not valid on a required path
  void p.update("p1", { "address.city": deleteField() });
  // A record entry may be absent, so deleteField clears one
  const rooms = db.collection(
    collection(
      "rooms",
      z.object({ members: z.record(z.string(), z.number()) }),
    ),
  );
  void rooms.update("r1", { "members.alice": deleteField() });
  void rooms.set("r1", { members: { alice: deleteField() } }, { merge: true });
  // @ts-expect-error a whole-map update replaces the record, it cannot nest a deletion
  void rooms.update("r1", { members: { alice: deleteField() } });
  // Update keys are checked even when the data comes from a variable
  const patch = { age: 37, nickname: "J" };
  // @ts-expect-error nickname is not a schema field
  void u.update("john", patch);
  // @ts-expect-error nickname is not a schema field
  void u.doc("john").update(patch);
  const geo = { "address.geo": { lat: 1, lng: 2, alt: 3 } };
  // @ts-expect-error alt is not a field of the map the path replaces
  void p.update("p1", geo);
  void db.runTransaction(async (tx) => {
    // @ts-expect-error nickname is not a schema field
    tx.update(u.doc("john"), patch);
  });
  // @ts-expect-error nickname is not a schema field
  db.batch().update(u.doc("john"), patch);
  const ageOnly = { age: 37 };
  void u.update("john", ageOnly);
}

function writeTypes(): void {
  const u = db.collection(users);
  // A full set takes value sentinels constrained to each field, deleteField excluded
  // @ts-expect-error increment is not valid on a string field
  void u.set("john", { ...sampleUser(), name: increment(1) });
  // @ts-expect-error serverTimestamp is not valid on a number field
  void u.set("john", { ...sampleUser(), age: serverTimestamp() });
  // @ts-expect-error deleteField cannot appear in a non-merge set
  void u.set("john", { ...sampleUser(), name: deleteField() });
  void u.set("john", { ...sampleUser(), createdAt: serverTimestamp() });
  // Sentinels never reach inside arrays, Firestore rejects them there
  const logs = collection(
    "logs",
    z.object({ entries: z.array(z.object({ at: z.date() })) }),
  );
  void db
    .collection(logs)
    // @ts-expect-error sentinels are not valid inside array elements
    .set("l1", { entries: [{ at: serverTimestamp() }] });
  const p = db.collection(places);
  void p.set("p1", { address: { city: "Leeds" } }, { merge: true });
  void p.set(
    "p1",
    { address: { geo: { lat: increment(1) } } },
    { merge: true },
  );
  void p.set("p1", { address: { note: deleteField() } }, { merge: true });
  const patch = {
    address: {
      city: "Leeds",
      note: deleteField(),
    },
  };
  const fields = {
    mergeFields: ["address.city", "address.note"],
  } satisfies MergeOptions<z.output<typeof places.schema>>;
  void p.set("p1", patch, fields);
  void p.doc("p1").set(patch, { merge: true });
  // @ts-expect-error merge and mergeFields are exclusive modes
  void p.set("p1", patch, { merge: true, mergeFields: ["address.city"] });
  void p.doc("p1").set(patch, fields);
  const batch = db.batch();
  batch.set(p.doc("p1"), patch, { merge: true });
  batch.set(p.doc("p1"), patch, fields);
  void db.runTransaction(async (tx) => {
    tx.set(p.doc("p1"), patch, { merge: true });
    tx.set(p.doc("p1"), patch, fields);
  });
  // @ts-expect-error full writes still require complete nested maps
  void p.set("p1", { ...samplePlace(), address: { city: "Leeds" } });
  // @ts-expect-error merge writes cannot delete required nested fields
  void p.set("p1", { address: { city: deleteField() } }, { merge: true });
  // @ts-expect-error nested values must match their field type
  void p.set("p1", { address: { city: 1 } }, { merge: true });
  // @ts-expect-error nested sentinels must match their field type
  void p.set("p1", { address: { city: increment(1) } }, { merge: true });
  // @ts-expect-error optional nested fields exclude explicit undefined
  void p.set("p1", { address: { note: undefined } }, { merge: true });
  // @ts-expect-error array elements remain complete in merge writes
  void db.collection(logs).set("l1", { entries: [{}] }, { merge: true });
  void db
    .collection(logs)
    // @ts-expect-error merge writes cannot put sentinels inside array elements
    .set("l1", { entries: [{ at: serverTimestamp() }] }, { merge: true });
  // @ts-expect-error dates remain atomic in merge writes
  void p.set("p1", { stats: { lastVisit: {} } }, { merge: true });
  // @ts-expect-error dotted keys are not part of the merge set surface
  void p.set("p1", { "address.city": "London" }, { merge: true });
  // A merge set whole-map value carries nested sentinels
  void p.set(
    "p1",
    { stats: { visits: increment(1), lastVisit: serverTimestamp() } },
    { merge: true },
  );
  // mergeFields names known field paths only
  // @ts-expect-error nope is not a field path on this schema
  void p.set("p1", { name: "x" }, { mergeFields: ["nope"] });
  // A batch writes but never reads, and has no add
  const b = db.batch();
  const a = u.doc("a");
  b.set(a, sampleUser());
  b.update(a, { age: increment(1) });
  b.delete(a);
  // @ts-expect-error a batch cannot read
  void b.get(a);
  // @ts-expect-error batch has no add, nothing returns an id pre-commit
  void b.add(sampleUser());
  // @ts-expect-error batch writes are typed by the document's schema
  b.update(a, { age: "old" });
  void db.runTransaction(async (tx) => {
    // @ts-expect-error transaction writes are typed by the document's schema
    tx.set(a, { name: "John" });
  });
  // @ts-expect-error id comes from the path, not a schema field
  void collection("bad", z.object({ id: z.string() }));
  // @ts-expect-error meta is document metadata, not a schema field
  void collection("bad", z.object({ meta: z.object({ path: z.string() }) }));
  // @ts-expect-error optional meta still conflicts with document metadata
  void collection("bad", z.object({ meta: z.string().optional() }));
  const variants = z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("plain"),
      name: z.string(),
    }),
    z.object({
      kind: z.literal("located"),
      meta: z.string(),
    }),
  ]);
  // @ts-expect-error meta is reserved even when only one union member declares it
  void collection("bad", variants);
  // path is an ordinary data field
  void collection("ok", z.object({ path: z.string() }));
  // @ts-expect-error a root index signature would admit id and meta
  void collection("bad", z.record(z.string(), z.number()));
  // @ts-expect-error id is excluded from writes
  void u.set("john", { ...sampleUser(), id: "john" });
  // @ts-expect-error meta is excluded from writes
  void u.set("john", { ...sampleUser(), meta: { path: "users/john" } });
  // @ts-expect-error meta is excluded from updates
  void u.update("john", { meta: { path: "users/jane" } });
}

function schemaTypes(): void {
  // Neutral value types are named in a schema without importing an SDK
  const assets = collection(
    "assets",
    z.object({
      location: z.custom<GeoPoint>(),
      owner: z.custom<DocumentReference>(),
      embedding: z.custom<VectorValue>(),
    }),
  );
  function readAsset(doc: Doc<typeof assets.schema>): void {
    const lat: number = doc.location.latitude;
    const id: string = doc.owner.id;
    const path: string = doc.meta.path;
    const vec: number[] = doc.embedding.toArray();
    void lat;
    void id;
    void path;
    void vec;
  }
  void readAsset;
  // Both SDK refs are neutral DocumentReferences, a plain map is not
  const adminOwner: DocumentReference = adminDocRef(
    db.collection(assets).doc("a"),
  );
  const webOwner: DocumentReference = webDocRef(db.collection(assets).doc("a"));
  void adminOwner;
  void webOwner;
  // @ts-expect-error a map with id and path is not a reference
  const fakeOwner: DocumentReference = { id: "a", path: "assets/a" };
  void fakeOwner;
  // A map with id and path fields is still a map, nested paths and sentinels work
  const files = db.collection(
    collection(
      "files",
      z.object({
        file: z.object({ id: z.string(), path: z.string(), size: z.number() }),
      }),
    ),
  );
  void files.where("file.size", "==", 1);
  void files.sum("file.size");
  void files.update("f", { "file.size": increment(1) });
  void files.set("f", { file: { id: "a", path: "b", size: increment(1) } });
  // A reference field stays atomic
  // @ts-expect-error no path into a reference
  void db.collection(assets).where("owner.id", "==", "a");
  // Raw paths are checked against the schema, nested maps included
  void collection("events", z.object({ stats: z.object({ ts: z.date() }) }), {
    raw: ["stats.ts"],
  });
  // @ts-expect-error raw path must name a schema field
  void collection("events", z.object({ at: z.date() }), { raw: ["ta"] });
  // Every def is a CollectionDef, so defs can be listed together
  const defs: CollectionDef[] = [users, posts];
  void defs;
}

// Writes are exact, a field the schema lacks fails even from a variable
function exactWriteTypes(): void {
  const u = db.collection(users);
  const p = db.collection(places);
  const form = { ...sampleUser(), password: "x" };
  // @ts-expect-error password is not a schema field
  void u.set("john", form);
  // @ts-expect-error password is not a schema field
  void u.add(form);
  // @ts-expect-error password is not a schema field
  void u.doc("john").set(form);
  const patch = { age: 37, nickname: "J" };
  // @ts-expect-error nickname is not a schema field
  void u.set("john", patch, { merge: true });
  void db.runTransaction(async (tx) => {
    // @ts-expect-error password is not a schema field
    tx.set(u.doc("john"), form);
  });
  // @ts-expect-error password is not a schema field
  db.batch().set(u.doc("john"), form);
  const moved = {
    ...samplePlace(),
    address: { ...samplePlace().address, country: "UK" },
  };
  // @ts-expect-error country is not a field of the nested map
  void p.set("p1", moved);
  const logs = db.collection(
    collection(
      "logs",
      z.object({ entries: z.array(z.object({ at: z.date() })) }),
    ),
  );
  const entries = { entries: [{ at: new Date(), by: "x" }] };
  // @ts-expect-error by is not a field of the array element
  void logs.set("l1", entries);
  // Schema fields from a variable still compile
  const data = sampleUser();
  void u.set("john", data);
  void u.add(data);
  const ageOnly = { age: 37 };
  void u.set("john", ageOnly, { merge: true });
}

// Writes and array-valued query operators take any readonly array, including what a read produced
function readonlyArrayTypes(): void {
  const albums = collection(
    "albums",
    z.object({ tags: z.array(z.string()).readonly() }),
  );
  const a = db.collection(albums);
  function copy(doc: Doc<typeof albums.schema>): void {
    void a.set("copy", doc);
    void a.add(doc);
    void a.update("copy", { tags: doc.tags });
    void a.set("copy", { tags: doc.tags }, { merge: true });
    void a.set("copy", { tags: doc.tags }, { mergeFields: ["tags"] as const });
  }
  void copy;
  const ids = ["a", "b"] as const;
  void a.where("tags", "array-contains-any", ids);
  void a.where(documentId(), "in", ids);
  const ages = [20, 40] as const;
  const tags = ["tag1"] as const;
  const u = db.collection(users);
  void u.where("age", "in", ages);
  void u.where("age", "not-in", ages);
  void u.set("john", { ...sampleUser(), tags });
  // @ts-expect-error array-contains-any element type must match the array element type
  void a.where("tags", "array-contains-any", [1, 2] as const);
  // @ts-expect-error in takes an array of the field type
  void u.where("age", "in", ["old"] as const);
}

declare const user: Doc<typeof users.schema>;
declare const post: Doc<typeof posts.schema>;

function cursorTypes(): void {
  const byAge = db.collection(users).orderBy("age");
  const byAgeThenId = byAge.orderBy(documentId());
  // Values follow the orderBy chain, any non-empty prefix of it
  void byAge.startAfter(30);
  void byAgeThenId.startAfter(30, "john");
  void byAgeThenId.endBefore(30);
  void db.collection(users).orderBy("createdAt").startAt(new Date());
  void db.collectionGroup(users).orderBy(documentId()).startAt("users/john");
  // where() and limit() keep the chain
  void byAge.where("name", "==", "John").limit(1).startAfter(30);
  // @ts-expect-error value type must match the ordered field (age is a number)
  void byAge.startAfter("old");
  // @ts-expect-error a document is not a cursor value
  void byAgeThenId.startAfter(user);
  // Document cursors need documentId() in the chain
  void byAgeThenId.startAfterDoc(user);
  void byAgeThenId.endBeforeDoc(user);
  // @ts-expect-error without documentId() the position is not unique
  void byAge.startAfterDoc(user);
  // @ts-expect-error document must come from the same schema
  void byAgeThenId.startAfterDoc(post);
  // @ts-expect-error a collection has no cursors until it is ordered
  void db.collection(users).startAt(20);
  // @ts-expect-error a filtered query has no cursors until it is ordered
  void db.collection(users).where("age", ">=", 18).startAfterDoc(user);
  // @ts-expect-error a collection group has no cursors until it is ordered
  void db.collectionGroup(users).endBefore("users/john");
}

// or() and and() filters are typed like where()
function compositeFilterTypes(): void {
  const u = db.collection(users);
  void u
    .orderBy("age")
    .where(({ or, and, where }) =>
      or(
        and(where("age", ">", 20), where("name", "==", "B")),
        where("tags", "array-contains", "a"),
        where("tags", "array-contains", "b"),
        where(documentId(), "in", ["c"]),
      ),
    )
    .where("age", "<", 50)
    .startAfter(20);
  void u.where(({ or, where }) =>
    // @ts-expect-error liks is not a field
    or(where("liks", ">=", 1), where("name", "==", "A")),
  );
  void u.where(({ or, where }) =>
    // @ts-expect-error age is a number
    or(where("age", ">=", "old"), where("name", "==", "A")),
  );
  void u.where(({ or, where }) => {
    const filters: Array<Filter> = [where("age", ">=", 18)];

    return or(...filters);
  });
}

// A union schema queries any member's field, typed by the members declaring it
function unionTypes(): void {
  const shapes = collection(
    "shapes",
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("a"), label: z.string(), n: z.number() }),
      z.object({ kind: z.literal("b"), title: z.string(), m: z.number() }),
      z.object({
        kind: z.literal("c"),
        m: z.string(),
        empty: z.null(),
        box: z.object({ w: z.string() }),
      }),
      z.object({ kind: z.literal("d"), box: z.object({ w: z.number() }) }),
    ]),
  );
  const s = db.collection(shapes);
  void s.where("label", "==", "x");
  void s.orderBy("label").startAt("x");
  void s.sum("n");
  // @ts-expect-error sum requires a numeric field, not a member's string
  void s.sum("label");
  // @ts-expect-error sum requires the field numeric in every member declaring it
  void s.sum("m");
  // @ts-expect-error average requires a numeric field, not a null-only one
  void s.average("empty");
  // update reaches into a map only some members declare, typed by those members
  void s.update("s1", { "box.w": 2 });
  void s.update("s1", { "box.w": "wide" });
  // @ts-expect-error value type must match a member declaring the path
  void s.update("s1", { "box.w": true });
  // @ts-expect-error a mixed update still types each path
  void s.update("s1", { label: "x", "box.w": true });
  // A union-typed field takes the same paths, typed by the members declaring them
  const orders = db.collection(
    collection(
      "orders",
      z.object({
        payment: z.union([
          z.object({ last4: z.string() }),
          z.object({ iban: z.string() }),
        ]),
      }),
    ),
  );
  void orders.update("o1", { "payment.last4": "4242" });
  // @ts-expect-error value type must match the member declaring the path
  void orders.update("o1", { "payment.last4": 4242 });
}

// Typed refs carry the write shape so SDK writes need no id or meta
declare const adminFirestore: AdminFirestore;

function refTypes(): void {
  const p = db.collection(posts);
  const adminRef = adminDocRef(p.doc("hello"));
  void adminRef.set({ title: "Hi", likes: 0 });
  void adminRef.create({ title: "Hi", likes: 0 });
  void adminFirestore.batch().set(adminRef, { title: "Hi", likes: 0 });
  // @ts-expect-error id is location metadata, never part of a write
  void adminRef.set({ title: "Hi", likes: 0, id: "hello" });
  void adminQueryRef(p.orderBy("likes").orderBy(documentId()));
  const webRef = webDocRef(p.doc("hello"));
  void setDoc(webRef, { title: "Hi", likes: 0 });
  // @ts-expect-error meta is location metadata, never part of a write
  void setDoc(webRef, { title: "Hi", likes: 0, meta: { path: "posts/hello" } });
}

void queryTypes;
void updateTypes;
void writeTypes;
void schemaTypes;
void readonlyArrayTypes;
void cursorTypes;
void exactWriteTypes;
void compositeFilterTypes;
void unionTypes;
void refTypes;
