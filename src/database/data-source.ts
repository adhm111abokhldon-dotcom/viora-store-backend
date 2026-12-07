import { DataSource, DataSourceOptions } from 'typeorm';
import { join } from 'path';

export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'postgres',
  password: process.env.DB_PASSWORD ?? 'postgres',
  database: process.env.DB_DATABASE ?? 'viora_store',

  entities: [join(process.cwd(), 'dist', '**', '*.entity.js')],
  migrations: [join(process.cwd(), 'dist', 'database', 'migrations', '*.js')],

  migrationsRun: false,
  synchronize: false,
  logging: false,
};

export const AppDataSource = new DataSource(dataSourceOptions);
