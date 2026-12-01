import type { Pool, PoolClient } from "pg";

export const movementTypes = ["in", "out", "adjustment"] as const;
export type MovementType = (typeof movementTypes)[number];

export type MovementInput = {
  productId: string;
  type: MovementType;
  qty: number;
  note: string | null;
};

export type Movement = {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  type: MovementType;
  qty: number;
  note: string | null;
  createdAt: string;
};

export type MovementFilters = {
  productId?: string;
  type?: MovementType;
};

export class ProductNotFoundError extends Error {}
export class InsufficientStockError extends Error {}

type Db = Pick<Pool, "query">;

const selectMovement = `
  m.id,
  m.product_id AS "productId",
  p.sku,
  p.name AS "productName",
  m.type,
  m.qty,
  m.note,
  m.created_at AS "createdAt"
`;

export async function listMovements(
  pool: Pool,
  filters: MovementFilters = {},
): Promise<Movement[]> {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.productId) {
    params.push(filters.productId);
    where.push(`m.product_id = $${params.length}`);
  }
  if (filters.type) {
    params.push(filters.type);
    where.push(`m.type = $${params.length}`);
  }

  const { rows } = await pool.query<Movement>(
    `SELECT ${selectMovement}
     FROM stock_movements m
     JOIN products p ON p.id = m.product_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 200`,
    params,
  );
  return rows;
}

// qty disimpan bertanda: in > 0, out < 0. Klien cukup mengirim qty positif.
export async function createMovement(
  pool: Pool,
  input: MovementInput,
): Promise<Movement> {
  const client: PoolClient = await pool.connect();

  try {
    await client.query("BEGIN");

    const { rows: products } = await client.query(
      "SELECT 1 FROM products WHERE id = $1",
      [input.productId],
    );
    if (!products[0]) throw new ProductNotFoundError();

    const signedQty =
      input.type === "in"
        ? Math.abs(input.qty)
        : input.type === "out"
          ? -Math.abs(input.qty)
          : input.qty;

    const { rows: inserted } = await client.query<{ id: string }>(
      `INSERT INTO stock_movements (product_id, type, qty, note)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [input.productId, input.type, signedQty, input.note],
    );

    const { rows: stock } = await client.query<{ stock: number }>(
      `SELECT COALESCE(SUM(qty), 0)::int AS stock
       FROM stock_movements
       WHERE product_id = $1`,
      [input.productId],
    );
    if (stock[0].stock < 0) throw new InsufficientStockError();

    await client.query("COMMIT");
    return getMovement(client, inserted[0].id);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function getMovement(db: Db, id: string): Promise<Movement> {
  const { rows } = await db.query<Movement>(
    `SELECT ${selectMovement}
     FROM stock_movements m
     JOIN products p ON p.id = m.product_id
     WHERE m.id = $1`,
    [id],
  );
  return rows[0];
}
