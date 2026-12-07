import type { MigrationInterface, QueryRunner } from 'typeorm';
import { Table, TableColumn, TableIndex } from 'typeorm';

export class Phase2InitialSchema1796490000000
  implements MigrationInterface
{
  name = 'Phase2InitialSchema1796490000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.addColumn(
      'orders',
      new TableColumn({
        name: 'deliveredAt',
        type: 'timestamp',
        isNullable: true,
      }),
    );

    await queryRunner.addColumn(
      'orders',
      new TableColumn({
        name: 'deliveryCharged',
        type: 'numeric',
        precision: 10,
        scale: 2,
        default: '0',
      }),
    );

    await queryRunner.addColumn(
      'purchases',
      new TableColumn({
        name: 'referenceNumber',
        type: 'varchar',
        length: '255',
        isNullable: true,
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'advertising_expenses',
        columns: [
          {
            name: 'id',
            type: 'integer',
            isPrimary: true,
            isGenerated: true,
            generationStrategy: 'increment',
          },
          {
            name: 'adId',
            type: 'integer',
            isNullable: false,
          },
          {
            name: 'amount',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
          {
            name: 'date',
            type: 'date',
            isNullable: false,
          },
          {
            name: 'platform',
            type: 'varchar',
            length: '100',
            isNullable: false,
          },
          {
            name: 'note',
            type: 'text',
            isNullable: true,
          },
          {
            name: 'createdAt',
            type: 'timestamp',
            default: 'now()',
          },
        ],
        foreignKeys: [
          {
            columnNames: ['adId'],
            referencedTableName: 'ads',
            referencedColumnNames: ['id'],
            onDelete: 'CASCADE',
          },
        ],
      }),
      true,
    );

    await queryRunner.createIndex(
      'orders',
      new TableIndex({
        name: 'IDX_ORDERS_STATUS_DELIVEREDAT',
        columnNames: ['status', 'deliveredAt'],
      }),
    );

    await queryRunner.createIndex(
      'orders',
      new TableIndex({
        name: 'IDX_ORDERS_ADID_STATUS',
        columnNames: ['adId', 'status'],
      }),
    );

    await queryRunner.createIndex(
      'advertising_expenses',
      new TableIndex({
        name: 'IDX_ADVERTISING_EXPENSES_ADID_DATE',
        columnNames: ['adId', 'date'],
      }),
    );

    await queryRunner.createIndex(
      'purchases',
      new TableIndex({
        name: 'IDX_PURCHASES_REFERENCENUMBER',
        columnNames: ['referenceNumber'],
      }),
    );

    await queryRunner.createIndex(
      'purchases',
      new TableIndex({
        name: 'IDX_PURCHASES_PURCHASEDATE',
        columnNames: ['purchaseDate'],
      }),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropIndex(
      'purchases',
      'IDX_PURCHASES_PURCHASEDATE',
    );
    await queryRunner.dropIndex(
      'purchases',
      'IDX_PURCHASES_REFERENCENUMBER',
    );
    await queryRunner.dropIndex(
      'advertising_expenses',
      'IDX_ADVERTISING_EXPENSES_ADID_DATE',
    );
    await queryRunner.dropIndex(
      'orders',
      'IDX_ORDERS_ADID_STATUS',
    );
    await queryRunner.dropIndex(
      'orders',
      'IDX_ORDERS_STATUS_DELIVEREDAT',
    );

    await queryRunner.dropTable('advertising_expenses');

    await queryRunner.dropColumn('purchases', 'referenceNumber');
    await queryRunner.dropColumn('orders', 'deliveryCharged');
    await queryRunner.dropColumn('orders', 'deliveredAt');
  }
}
