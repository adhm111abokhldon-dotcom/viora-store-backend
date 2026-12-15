import 'reflect-metadata';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { destinationConfig, required } from './connection.js';
import { readMongo } from './source.js';
import { validateMapping } from './plan.js';
import { importOrders } from './importer.js';

async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      mapping: { type: 'string' },
    },
  });
  if (!values.mapping || (values.apply && values['dry-run']))
    throw new Error('Provide --mapping FILE and one mode');
  const mapping: unknown = JSON.parse(
    (await readFile(values.mapping, 'utf8')).replace(/^\uFEFF/, ''),
  );
  validateMapping(mapping);
  const apply = values.apply === true;
  const { destination, target } = destinationConfig(apply);
  const source = await readMongo(
    required('LEGACY_MONGO_URI'),
    required('LEGACY_MONGO_DB'),
    required('LEGACY_MONGO_USER'),
  );
  await destination.initialize();
  try {
    const { imported } = await importOrders(
      destination,
      source,
      mapping,
      apply,
      (report) => {
        console.log(
          JSON.stringify(
            {
              mode: apply ? 'apply' : 'dry-run',
              host: target.host,
              database: target.pathname.slice(1),
              ...report,
            },
            null,
            2,
          ),
        );
      },
    );
    console.log(JSON.stringify({ imported }));
  } finally {
    await destination.destroy();
  }
}

main().catch((error: unknown) => {
  // Connection strings and rejected SQL parameters may contain secrets or PII.
  const message = error instanceof Error ? error.message : '';
  console.error(
    /^(Missing LEGACY_|Expected |Provide --mapping|Invalid (products|pending)|Pending reservation)/.test(
      message,
    )
      ? message
      : 'Import stopped. Check credentials, read role, schema, mapping and destination configuration.',
  );
  process.exitCode = 1;
});
