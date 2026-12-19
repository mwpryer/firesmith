import { beforeEach, describe, expect, it } from "bun:test";

import { allKits } from "./emulator";
import { posts, sampleUser, users } from "./support";

for (const kit of allKits) {
  describe(kit.name, () => {
    describe("transactions", () => {
      beforeEach(() => kit.clear());

      it("commits reads and writes across a document and a subcollection", async () => {
        const col = kit.db.collection(users);
        const johnPosts = col.doc("john").collection(posts);
        await col.set("john", sampleUser({ age: 36 }));
        await johnPosts.set("p1", {
          title: "Draft",
          likes: 0,
        });

        // All reads precede all writes
        const paths = await kit.db.runTransaction(async (tx) => {
          const john = await tx.get(col.doc("john"));
          const post = await tx.get(johnPosts.doc("p1"));
          tx.set(col.doc("john"), { ...john!, age: john!.age + 1 });
          tx.update(johnPosts.doc("p1"), { likes: post!.likes + 1 });

          return [john!.meta.path, post!.meta.path];
        });

        expect(paths).toEqual(["users/john", "users/john/posts/p1"]);
        expect((await col.get("john"))!.age).toBe(37);
        expect((await johnPosts.get("p1"))!.likes).toBe(1);
      });

      it("accepts a merge set and an explicit maxAttempts", async () => {
        const col = kit.db.collection(users);
        await col.set("john", sampleUser({ age: 36 }));
        await kit.db.runTransaction(
          async (tx) => {
            const john = await tx.get(col.doc("john"));
            tx.set(col.doc("john"), { age: john!.age + 1 }, { merge: true });
          },
          { maxAttempts: 1 },
        );
        const john = await col.get("john");
        expect(john!.age).toBe(37);
        expect(john!.name).toBe("John Doe");
      });

      it("deletes a document and reads a missing one as null", async () => {
        const john = kit.db.collection(users).doc("john");
        await john.set(sampleUser());
        await kit.db.runTransaction(async (tx) => {
          tx.delete(john);
        });
        const read = await kit.db.runTransaction((tx) => tx.get(john));
        expect(read).toBeNull();
      });

      it("rejects a read issued after a write", async () => {
        const john = kit.db.collection(users).doc("john");
        await john.set(sampleUser());
        await expect(
          kit.db.runTransaction(async (tx) => {
            tx.set(john, sampleUser({ age: 99 }));
            await tx.get(john);
          }),
        ).rejects.toThrow();
      });
    });
  });
}
