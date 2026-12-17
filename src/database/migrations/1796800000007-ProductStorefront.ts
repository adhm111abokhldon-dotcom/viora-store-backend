import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductStorefront1796800000007 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE "products"
    ADD COLUMN "nameEn" varchar(150),
    ADD COLUMN "nameAr" varchar(150),
    ADD COLUMN "shortDescriptionEn" text,
    ADD COLUMN "shortDescriptionAr" text,
    ADD COLUMN "descriptionEn" text,
    ADD COLUMN "descriptionAr" text,
    ADD COLUMN "benefitsEn" text,
    ADD COLUMN "benefitsAr" text,
    ADD COLUMN "ingredientsEn" text,
    ADD COLUMN "ingredientsAr" text,
    ADD COLUMN "howToUseEn" text,
    ADD COLUMN "howToUseAr" text,
    ADD COLUMN "seoTitleEn" varchar(70),
    ADD COLUMN "seoTitleAr" varchar(70),
    ADD COLUMN "seoDescriptionEn" varchar(180),
    ADD COLUMN "seoDescriptionAr" varchar(180),
    ADD COLUMN category varchar(32),
    ADD COLUMN "skinConcerns" varchar[] NOT NULL DEFAULT '{}',
    ADD COLUMN "isFeatured" boolean NOT NULL DEFAULT false,
    ADD COLUMN "isBestSeller" boolean NOT NULL DEFAULT false,
    ADD COLUMN "sortOrder" integer NOT NULL DEFAULT 0`);
  }
  async down(runner: QueryRunner) {
    await runner.query(`ALTER TABLE "products"
    DROP COLUMN "nameEn",
    DROP COLUMN "nameAr",
    DROP COLUMN "shortDescriptionEn",
    DROP COLUMN "shortDescriptionAr",
    DROP COLUMN "descriptionEn",
    DROP COLUMN "descriptionAr",
    DROP COLUMN "benefitsEn",
    DROP COLUMN "benefitsAr",
    DROP COLUMN "ingredientsEn",
    DROP COLUMN "ingredientsAr",
    DROP COLUMN "howToUseEn",
    DROP COLUMN "howToUseAr",
    DROP COLUMN "seoTitleEn",
    DROP COLUMN "seoTitleAr",
    DROP COLUMN "seoDescriptionEn",
    DROP COLUMN "seoDescriptionAr",
    DROP COLUMN category,
    DROP COLUMN "skinConcerns",
    DROP COLUMN "isFeatured",
    DROP COLUMN "isBestSeller",
    DROP COLUMN "sortOrder"`);
  }
}
