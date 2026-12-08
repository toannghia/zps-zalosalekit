import { randomBytes } from "node:crypto";
import pg from "pg";
import { setDefaultScope, now, openDb, runAsSystem, type Database } from "../../src/db.ts";

/**
 * Mỗi file test chạy trên một database PostgreSQL riêng, tạo mới rồi xoá khi xong.
 * Chuỗi kết nối lấy từ TEST_DATABASE_URL (hoặc DATABASE_URL); tài khoản cần quyền CREATE DATABASE.
 */
const baseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

function withDb(url: string, name: string) {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

export type TestDb = {
  db: Database;
  url: string;
  /** Đơn vị mặc định của file test (phạm vi của luồng test đã đặt sẵn vào đơn vị này). */
  unitId: number;
  createUnit: (code: string, name?: string) => Promise<number>;
  close: () => Promise<void>;
};

export async function testDb(): Promise<TestDb> {
  if (!baseUrl) throw new Error("Cần TEST_DATABASE_URL (hoặc DATABASE_URL) trỏ tới PostgreSQL để chạy test");
  const name = `salekit_test_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = withDb(baseUrl, name);
  const db = await openDb(url, { max: 5 });
  const createUnit = async (code: string, unitName = code) =>
    ((await runAsSystem(() => db.prepare("INSERT INTO units (code, name, created_at) VALUES (?, ?, ?) RETURNING id").get(code, unitName, now()))) as { id: number }).id;
  const unitId = await createUnit("don-vi-1", "Đơn vị #1");
  setDefaultScope({ kind: "unit", unitId });
  return {
    db,
    url,
    unitId,
    createUnit,
    close: async () => {
      await db.close();
      const c = new pg.Client({ connectionString: baseUrl });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
