import type { MigrationInterface, QueryRunner } from 'typeorm';

export class LegacyOrders1796800000004 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE orders
      ADD COLUMN "legacyMongoId" varchar(24) UNIQUE,
      ADD COLUMN "legacyOrderNumber" varchar(20) UNIQUE,
      ALTER COLUMN "orderId" TYPE varchar(24),
      ALTER COLUMN address DROP NOT NULL,
      ALTER COLUMN "isPaymentReceived" DROP NOT NULL`);
  }

  async down(runner: QueryRunner) {
    const rows = await runner.query(
      'SELECT 1 FROM orders WHERE "legacyMongoId" IS NOT NULL LIMIT 1',
    );
    if (rows.length)
      throw new Error('Cannot remove import keys while imported orders exist');
    await runner.query(`ALTER TABLE orders
      DROP COLUMN "legacyMongoId", DROP COLUMN "legacyOrderNumber",
      ALTER COLUMN "orderId" TYPE varchar(10),
      ALTER COLUMN address SET NOT NULL,
      ALTER COLUMN "isPaymentReceived" SET NOT NULL`);
  }
}
