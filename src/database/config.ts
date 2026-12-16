import type { DataSourceOptions } from 'typeorm';

function required(env: NodeJS.ProcessEnv, key: string) {
  const value = env[key];
  if (!value?.trim()) throw new Error(`Missing ${key}`);
  return value;
}

function port(value: string, key: string) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)
    throw new Error(`Invalid ${key}`);
  return Number(value);
}

export function databaseOptions(env: NodeJS.ProcessEnv) {
  const host = required(env, 'DB_HOST').trim();
  if (!/^[\w.-]+$/.test(host) && host !== '::1')
    throw new Error('DB_HOST must be a hostname or IP address');
  const local = ['localhost', '127.0.0.1', '::1'].includes(host);
  return {
    type: 'postgres',
    host,
    port: port(required(env, 'DB_PORT'), 'DB_PORT'),
    username: required(env, 'DB_USERNAME'),
    password: required(env, 'DB_PASSWORD'),
    database: required(env, 'DB_DATABASE'),
    ssl: local ? false : { rejectUnauthorized: true },
    extra: { options: '-c timezone=UTC' },
    synchronize: false,
    migrationsRun: false,
    installExtensions: false,
    dropSchema: false,
  } satisfies DataSourceOptions;
}

export function applicationOptions(env: NodeJS.ProcessEnv) {
  if (env.PORT) port(env.PORT, 'PORT');
  if (env.NODE_ENV !== 'test') {
    for (const key of [
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ]) required(env, key);
  }
  return { ...databaseOptions(env), autoLoadEntities: true };
}
