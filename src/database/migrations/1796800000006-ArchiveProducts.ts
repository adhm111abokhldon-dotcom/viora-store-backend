import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ArchiveProducts1796800000006 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE products ADD COLUMN "archivedAt" timestamptz',
    );
  }

  async down(runner: QueryRunner) {
    const archived = await runner.query(
      'SELECT 1 FROM products WHERE "archivedAt" IS NOT NULL LIMIT 1',
    );
    if (archived.length)
      throw new Error(
        'Cannot remove archive state while archived products exist',
      );
    await runner.query('ALTER TABLE products DROP COLUMN "archivedAt"');
  }
}
