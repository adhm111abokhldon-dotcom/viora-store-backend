import { Table } from 'typeorm';
import type { QueryRunner } from 'typeorm';
import { InitialSchema1796800000000 } from './1796800000000-InitialSchema.js';

describe('InitialSchema1796800000000', () => {
  it('uses PostgreSQL SQL expressions for timestamp and string defaults', async () => {
    const tables: Table[] = [];
    const queryRunner = {
      createTable: vi.fn(async (table: Table) => {
        tables.push(table);
      }),
    } as unknown as QueryRunner;

    await new InitialSchema1796800000000().up(queryRunner);

    const columnDefault = (tableName: string, columnName: string) =>
      tables
        .find((table) => table.name === tableName)
        ?.columns.find((column) => column.name === columnName)?.default;

    expect(columnDefault('products', 'createdAt')).toBe('now()');
    expect(columnDefault('products', 'updatedAt')).toBe('now()');
    expect(columnDefault('ads', 'status')).toBe("'active'");
    expect(columnDefault('orders', 'status')).toBe("'pending'");
  });
});
