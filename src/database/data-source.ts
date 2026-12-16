import { DataSource, DataSourceOptions } from 'typeorm';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { join } from 'path';
import { databaseOptions } from './config.js';

const envFile = join(process.cwd(), '.env');
if (existsSync(envFile)) {
  loadEnvFile(envFile);
}

export const dataSourceOptions: DataSourceOptions = {
  ...databaseOptions(process.env),
  entities: [join(process.cwd(), 'dist', '**', '*.entity.js')],
  migrations: [
    join(process.cwd(), 'dist', 'database', 'migrations', '!(*.spec).js'),
  ],

  logging: false,
};

export const AppDataSource = new DataSource(dataSourceOptions);
