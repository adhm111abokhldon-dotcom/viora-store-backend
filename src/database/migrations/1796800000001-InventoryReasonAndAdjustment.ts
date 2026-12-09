import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InventoryReasonAndAdjustment1796800000001
  implements MigrationInterface
{
  name = 'InventoryReasonAndAdjustment1796800000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" ADD COLUMN "reason" character varying(255)`,
    );
    await queryRunner.query(
      `ALTER TYPE "inventory_movements_type_enum" ADD VALUE IF NOT EXISTS 'manual_adjustment'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_movements" DROP COLUMN "reason"`,
    );
  }
}
