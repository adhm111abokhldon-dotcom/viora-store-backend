import type { MigrationInterface, QueryRunner } from 'typeorm';

export class OrderCancellation1796800000005 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE orders ADD COLUMN "cancelledAt" timestamptz, ADD COLUMN "cancellationReason" text',
    );
  }

  async down(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE orders DROP COLUMN "cancellationReason", DROP COLUMN "cancelledAt"',
    );
  }
}
