import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";

import {
  createMovement,
  InsufficientStockError,
  listMovements,
  ProductNotFoundError,
} from "./service.ts";

const movement = {
  id: "9",
  productId: "1",
  sku: "OLI-10W40",
  productName: "Oli Mesin",
  type: "in",
  qty: 5,
  note: null,
  createdAt: "2026-01-01",
};

type Handler = (text: string, params?: unknown[]) => unknown;

function fakePool(handler: Handler) {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  const query = async (text: string, params?: unknown[]) => {
    calls.push({ text, params });
    return handler(text, params);
  };
  const client = { query, release: () => {} };
  const pool = {
    query,
    connect: async () => client,
  } as unknown as Pool;
  return { pool, calls };
}

const txHandler =
  (stock: number): Handler =>
  (text) => {
    if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") {
      return { rows: [] };
    }
    if (text.includes("FROM products")) return { rows: [{ "?column?": 1 }] };
    if (text.includes("INSERT INTO stock_movements")) {
      return { rows: [{ id: "9" }] };
    }
    if (text.includes("SUM(qty)")) return { rows: [{ stock }] };
    return { rows: [movement] };
  };

test("createMovement tipe in mengirim qty positif", async () => {
  const { pool, calls } = fakePool(txHandler(5));

  await createMovement(pool, {
    productId: "1",
    type: "in",
    qty: 5,
    note: null,
  });

  const insert = calls.find((c) => c.text.includes("INSERT INTO"));
  assert.deepEqual(insert?.params, ["1", "in", 5, null]);
  assert.ok(calls.some((c) => c.text === "COMMIT"));
});

test("createMovement tipe out mengirim qty negatif walau input positif", async () => {
  const { pool, calls } = fakePool(txHandler(3));

  await createMovement(pool, {
    productId: "1",
    type: "out",
    qty: 2,
    note: "rusak",
  });

  const insert = calls.find((c) => c.text.includes("INSERT INTO"));
  assert.deepEqual(insert?.params, ["1", "out", -2, "rusak"]);
});

test("createMovement menolak stok negatif dan rollback", async () => {
  const { pool, calls } = fakePool(txHandler(-1));

  await assert.rejects(
    () =>
      createMovement(pool, {
        productId: "1",
        type: "out",
        qty: 1,
        note: null,
      }),
    InsufficientStockError,
  );
  assert.ok(calls.some((c) => c.text === "ROLLBACK"));
  assert.ok(!calls.some((c) => c.text === "COMMIT"));
});

test("createMovement produk tidak ada ditolak", async () => {
  const { pool } = fakePool((text) => {
    if (text.includes("FROM products")) return { rows: [] };
    return { rows: [] };
  });

  await assert.rejects(
    () =>
      createMovement(pool, { productId: "99", type: "in", qty: 1, note: null }),
    ProductNotFoundError,
  );
});

test("listMovements menyusun filter productId dan type", async () => {
  const { pool, calls } = fakePool(() => ({ rows: [movement] }));

  await listMovements(pool, { productId: "1", type: "in" });

  assert.match(calls[0].text, /m\.product_id = \$1/);
  assert.match(calls[0].text, /m\.type = \$2/);
  assert.deepEqual(calls[0].params, ["1", "in"]);
});
