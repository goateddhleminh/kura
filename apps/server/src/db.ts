import { PrismaClient, type Prisma } from "@prisma/client";

let prismaSingleton: PrismaClient | null = null;

export function getPrisma(databaseUrl?: string): PrismaClient {
  if (!prismaSingleton) {
    prismaSingleton = new PrismaClient(
      databaseUrl
        ? {
            datasources: {
              db: { url: databaseUrl },
            },
          }
        : undefined,
    );
  }
  return prismaSingleton;
}

export async function disconnectPrisma(): Promise<void> {
  if (prismaSingleton) {
    await prismaSingleton.$disconnect();
    prismaSingleton = null;
  }
}

export type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Allocates the next strictly monotonic global sync_seq value from PostgreSQL.
 */
export async function nextSyncSeq(db: DbClient): Promise<bigint> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`SELECT nextval('sync_seq_global') AS seq`;
  const seq = rows[0]?.seq;
  if (seq === undefined) {
    throw new Error("Failed to allocate sync_seq_global value");
  }
  return seq;
}

/**
 * Allocates `count` strictly monotonic global sync_seq values in a single PostgreSQL round-trip.
 */
export async function allocateSyncSeqBatch(db: DbClient, count: number): Promise<bigint[]> {
  if (count <= 0) {
    return [];
  }
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    SELECT nextval('sync_seq_global')::bigint AS seq
    FROM generate_series(1, ${count})
  `;
  if (rows.length !== count) {
    throw new Error(`Expected ${count} sync_seq_global values, got ${rows.length}`);
  }
  return rows.map((r) => r.seq);
}
