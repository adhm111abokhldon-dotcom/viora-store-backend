import type { MigrationInterface, QueryRunner } from 'typeorm';

export class WindsorSyncAndLineIndexes1796800000002 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE windsor_sync_state (
        id integer PRIMARY KEY,
        issued bigint NOT NULL DEFAULT 0,
        applied bigint NOT NULL DEFAULT 0,
        "lastSyncedAt" timestamptz,
        coverage varchar(20)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "IDX_ORDER_ITEMS_ORDER" ON order_items ("orderId")',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_PURCHASE_ITEMS_PURCHASE" ON purchase_items ("purchaseId")',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_PURCHASE_ITEMS_PRODUCT_PURCHASE" ON purchase_items ("productId","purchaseId")',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_ORDERS_CREATED" ON orders ("createdAt",id)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "IDX_ORDERS_CREATED"');
    await queryRunner.query('DROP INDEX "IDX_PURCHASE_ITEMS_PRODUCT_PURCHASE"');
    await queryRunner.query('DROP INDEX "IDX_PURCHASE_ITEMS_PURCHASE"');
    await queryRunner.query('DROP INDEX "IDX_ORDER_ITEMS_ORDER"');
    await queryRunner.query('DROP TABLE windsor_sync_state');
  }
}
