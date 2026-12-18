import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductDiscount1796800000008 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE "products"
      ADD COLUMN "discountPercentage" smallint
      CONSTRAINT "products_discount_range" CHECK ("discountPercentage" BETWEEN 1 AND 100)`);
  }

  down(): Promise<void> {
    throw new Error(
      'Keep the additive discount column when rolling back the application.',
    );
  }
}
