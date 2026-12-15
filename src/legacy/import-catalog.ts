import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { destinationConfig, required } from './connection.js';
import { readCatalog, withReader } from './source.js';
import { prepareCatalog } from './catalog.js';

async function main() {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean' },
      apply: { type: 'boolean' },
      review: { type: 'string' },
      mapping: { type: 'string' },
    },
  });
  const apply = values.apply === true;
  if (
    apply
      ? values['dry-run'] ||
        !values.mapping ||
        !values.review ||
        !/^[a-f0-9]{64}$/.test(values.review)
      : values.review !== undefined || values.mapping !== undefined
  )
    throw new Error(
      'Expected --dry-run or --apply --review HASH --mapping NEW_FILE',
    );
  const { destination, target } = destinationConfig(apply);
  const database = required('LEGACY_MONGO_DB');
  if (
    database !== 'test' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    target.pathname !== '/viora_store'
  )
    throw new Error(
      'Expected Mongo database test and local PostgreSQL viora_store',
    );
  const source = await withReader(
    required('LEGACY_MONGO_URI'),
    database,
    required('LEGACY_MONGO_USER'),
    readCatalog,
  );
  await destination.initialize();
  try {
    const result = await prepareCatalog(destination, source, values.review);
    console.log(
      JSON.stringify(
        {
          mode: apply ? 'apply' : 'dry-run',
          host: target.host,
          database: 'viora_store',
          ...result,
        },
        null,
        2,
      ),
    );
    if (apply) {
      try {
        await writeFile(
          values.mapping!,
          JSON.stringify(result.mapping, null, 2) + '\n',
          { flag: 'wx' },
        );
      } catch {
        throw new Error(
          'Catalog committed. Mapping file could not be created. Use the mapping printed above.',
        );
      }
    }
  } finally {
    await destination.destroy();
  }
}
main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  console.error(
    /^(Missing LEGACY_|Expected |Catalog )/.test(message)
      ? message
      : 'Catalog stopped. Check reader, destination and mapping options.',
  );
  process.exitCode = 1;
});
