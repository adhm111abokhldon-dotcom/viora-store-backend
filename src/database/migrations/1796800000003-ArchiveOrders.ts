import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ArchiveOrders1796800000003 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS "deletedAt" timestamptz');
  }

  async down(runner: QueryRunner) {
    await runner.query('ALTER TABLE orders DROP COLUMN "deletedAt"');
  }
}
