// Only an explicitly supplied, disposable local database can run integration tests.
export const hasTestDatabase =
  process.env.VIORA_TEST_DB === '1' &&
  process.env.DB_HOST === '127.0.0.1' &&
  /^viora_test_[a-z0-9_]+$/.test(process.env.DB_DATABASE ?? '') &&
  Boolean(process.env.DB_PORT && process.env.DB_USERNAME);
