import { DataSource, DataSourceOptions } from 'typeorm';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { join } from 'path';

const envFile = join(process.cwd(), '.env');
if (existsSync(envFile)) {
  loadEnvFile(envFile);
}

export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'postgres',
  password: process.env.DB_PASSWORD ?? 'postgres',
  database: process.env.DB_DATABASE ?? 'viora_store',

  entities: [join(process.cwd(), 'dist', '**', '*.entity.js')],
  migrations: [
    join(process.cwd(), 'dist', 'database', 'migrations', '!(*.spec).js'),
  ],

  migrationsRun: true,
  synchronize: false,
  logging: false,
};

export const AppDataSource = new DataSource(dataSourceOptions);
