import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";

import { getPool } from "../../db.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import {
  createMovement,
  InsufficientStockError,
  listMovements,
  type MovementFilters,
  type MovementType,
  movementTypes,
  ProductNotFoundError,
} from "./service.ts";

const idPattern = /^\d+$/;

function readType(value: unknown): MovementType | undefined {
  return movementTypes.includes(value as MovementType)
    ? (value as MovementType)
    : undefined;
}

export function createStockRouter(getDb: () => Pool = getPool): Router {
  const router = Router();

  router.use(requireAuth(getDb));

  router.get("/movements", async (req: Request, res: Response) => {
    const filters: MovementFilters = {};

    const productId = req.query.productId;
    if (productId !== undefined) {
      if (typeof productId !== "string" || !idPattern.test(productId)) {
        res.status(400).json({ error: "productId tidak valid" });
        return;
      }
      filters.productId = productId;
    }

    const type = req.query.type;
    if (type !== undefined) {
      const parsed = readType(type);
      if (!parsed) {
        res.status(400).json({ error: "type harus in, out, atau adjustment" });
        return;
      }
      filters.type = parsed;
    }

    res.json(await listMovements(getDb(), filters));
  });

  router.post(
    "/movements",
    requireRole("ADMIN"),
    async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;

      const productId =
        typeof body.productId === "string" ? body.productId : "";
      if (!idPattern.test(productId)) {
        res.status(400).json({ error: "productId wajib diisi" });
        return;
      }

      const type = readType(body.type);
      if (!type) {
        res.status(400).json({ error: "type harus in, out, atau adjustment" });
        return;
      }

      const qty = body.qty;
      if (typeof qty !== "number" || !Number.isInteger(qty) || qty === 0) {
        res
          .status(400)
          .json({ error: "qty harus bilangan bulat bukan nol" });
        return;
      }

      if (type !== "adjustment" && qty < 0) {
        res
          .status(400)
          .json({ error: "qty untuk in/out harus positif" });
        return;
      }

      let note: string | null = null;
      if (body.note !== undefined && body.note !== null) {
        if (typeof body.note !== "string") {
          res.status(400).json({ error: "note harus teks" });
          return;
        }
        note = body.note.trim() || null;
      }

      try {
        const movement = await createMovement(getDb(), {
          productId,
          type,
          qty,
          note,
        });
        res.status(201).json(movement);
      } catch (err) {
        if (err instanceof ProductNotFoundError) {
          res.status(404).json({ error: "Produk tidak ditemukan" });
          return;
        }
        if (err instanceof InsufficientStockError) {
          res.status(400).json({ error: "Stok tidak boleh negatif" });
          return;
        }
        throw err;
      }
    },
  );

  return router;
}
