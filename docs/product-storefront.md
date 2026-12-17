# Product storefront

## Release order

Verify the target database, backup, public.products and the existing archive column before releasing the new entity. All queries loading full Product entities need these columns. The migration adds 21 columns without translating, copying or updating legacy text. It leaves classification empty. Reverting it drops the new fields and their contents.

For a restored schema with incomplete migration history, do **not** run the full migration chain. After reviewing the schema, use the following from the repository root with the intended administrative DB_* environment. The second command restricts TypeORM to a single migration and records it in the migration history. It does not reconcile older missing entries.

```sh
npm run build
node --input-type=module -e "import { AppDataSource as db } from './dist/database/data-source.js'; import { ProductStorefront1796800000007 as Only } from './dist/database/migrations/1796800000007-ProductStorefront.js'; db.setOptions({migrations:[Only]}); await db.initialize(); try { console.log((await db.runMigrations({transaction:'all'})).map(m=>m.name)) } finally { await db.destroy() }"
```

## Admin

POST /api/products and PATCH /api/products/:slug use the existing multipart data JSON. Keep the canonical name on creation. A localization edit leaves the slug and canonical name alone. Example PATCH data

```json
{"product":{"nameEn":"Cream","nameAr":"كريم","category":"cream","skinConcerns":["glow","hydration"],"sortOrder":10,"isBestSeller":false,"isFeatured":true}}
```

Append En or Ar to name (150), shortDescription, description, benefits, ingredients, howToUse, seoTitle (70), seoDescription (180). These strings and category accept null. Omitted properties remain unchanged on PATCH. Flags require JSON booleans and default to false. sortOrder accepts integers 0 through 2147483647 and defaults to 0.

Categories are serum, cream, cleanser, toner, eye-care, mask, sunscreen, mist, exfoliant, ampoule, bundle and other. Bundle is a label only. skinConcerns accepts a unique array drawn from acne-pores, pigmentation, anti-aging, hydration and glow. Use [] to clear it.

## Public reads

- GET /api/products/storefront?lang=ar&brand=Viora&category=cream&concern=glow&featured=true&bestSeller=false
- GET /api/products/storefront/:slug?lang=en

The list combines optional exact brand, category, single concern and true/false filters with AND. It returns visible, non-archived products in descending sortOrder, createdAt, id order. Detail uses the same visibility restriction. Invalid language or controlled filter values return 400.

Both return localized text under unsuffixed keys. English (default) reads En, legacy, Ar. Arabic reads Ar, En, legacy. Blank translations are skipped. SEO uses the requested language then the other language. Missing optional values return null. These are read-time choices. The public projection retains image URLs and sale price while omitting cost, stock quantity and raw language fields. Admin endpoints expose sensitive data and require separate access controls.
