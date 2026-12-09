import type { MigrationInterface, QueryRunner } from 'typeorm';
import {
  Table,
  type TableColumnOptions,
  type TableForeignKeyOptions,
  type TableIndexOptions,
  type TableUniqueOptions,
} from 'typeorm';

function idColumn(): TableColumnOptions {
  return {
    name: 'id',
    type: 'integer',
    isPrimary: true,
    isGenerated: true,
    generationStrategy: 'increment',
  };
}

function timestampColumn(name: string): TableColumnOptions {
  return {
    name,
    type: 'timestamp',
    isNullable: false,
    default: () => 'now()',
  };
}

function createTable(
  name: string,
  columns: TableColumnOptions[],
  options: {
    foreignKeys?: TableForeignKeyOptions[];
    indices?: TableIndexOptions[];
    uniques?: TableUniqueOptions[];
  } = {},
) {
  return new Table({
    name,
    columns,
    foreignKeys: options.foreignKeys,
    indices: options.indices,
    uniques: options.uniques,
  });
}

export class InitialSchema1796800000000 implements MigrationInterface {
  name = 'InitialSchema1796800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      createTable(
        'products',
        [
          idColumn(),
          { name: 'name', type: 'varchar', length: '150', isNullable: false },
          {
            name: 'productNumber',
            type: 'varchar',
            length: '50',
            isNullable: true,
          },
          {
            name: 'brand',
            type: 'varchar',
            length: '100',
            isNullable: true,
          },
          {
            name: 'slug',
            type: 'varchar',
            length: '180',
            isNullable: false,
          },
          {
            name: 'costPrice',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
          {
            name: 'defaultSalePrice',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
          {
            name: 'stockQuantity',
            type: 'integer',
            isNullable: false,
            default: 0,
          },
          { name: 'shortDescription', type: 'text', isNullable: true },
          { name: 'description', type: 'text', isNullable: true },
          { name: 'benefits', type: 'text', isNullable: true },
          { name: 'ingredients', type: 'text', isNullable: true },
          { name: 'howToUse', type: 'text', isNullable: true },
          {
            name: 'size',
            type: 'varchar',
            length: '100',
            isNullable: true,
          },
          {
            name: 'sizeUnit',
            type: 'varchar',
            length: '10',
            isNullable: true,
          },
          {
            name: 'isVisible',
            type: 'boolean',
            isNullable: false,
            default: false,
          },
          {
            name: 'isAvailable',
            type: 'boolean',
            isNullable: false,
          },
          timestampColumn('createdAt'),
          timestampColumn('updatedAt'),
        ],
        {
          uniques: [
            {
              name: 'UQ_3039f90fdadbfbc3438193f47d6',
              columnNames: ['productNumber'],
            },
            {
              name: 'UQ_464f927ae360106b783ed0b4106',
              columnNames: ['slug'],
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable(
        'ads',
        [
          idColumn(),
          {
            name: 'status',
            type: 'varchar',
            length: '20',
            isNullable: false,
            default: 'active',
          },
          {
            name: 'externalAdId',
            type: 'varchar',
            length: '150',
            isNullable: false,
          },
          {
            name: 'adName',
            type: 'varchar',
            length: '255',
            isNullable: false,
          },
          {
            name: 'campaignId',
            type: 'varchar',
            length: '150',
            isNullable: true,
          },
          {
            name: 'campaignName',
            type: 'varchar',
            length: '255',
            isNullable: true,
          },
          {
            name: 'adSetId',
            type: 'varchar',
            length: '150',
            isNullable: true,
          },
          {
            name: 'adSetName',
            type: 'varchar',
            length: '255',
            isNullable: true,
          },
          {
            name: 'totalSpend',
            type: 'numeric',
            precision: 12,
            scale: 2,
            isNullable: false,
            default: '0',
          },
          {
            name: 'isActive',
            type: 'boolean',
            isNullable: false,
            default: true,
          },
          {
            name: 'lastSyncedAt',
            type: 'timestamp',
            isNullable: true,
          },
          timestampColumn('createdAt'),
          timestampColumn('updatedAt'),
        ],
        {
          uniques: [
            {
              name: 'UQ_8fc28aa014d09a244e40e417d86',
              columnNames: ['externalAdId'],
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable('purchases', [
        idColumn(),
        {
          name: 'supplierName',
          type: 'varchar',
          length: '150',
          isNullable: false,
        },
        { name: 'purchaseDate', type: 'date', isNullable: false },
        { name: 'notes', type: 'text', isNullable: true },
        {
          name: 'productsCost',
          type: 'numeric',
          precision: 10,
          scale: 2,
          isNullable: false,
        },
        {
          name: 'deliveryCost',
          type: 'numeric',
          precision: 10,
          scale: 2,
          isNullable: false,
          default: '0',
        },
        {
          name: 'totalCost',
          type: 'numeric',
          precision: 10,
          scale: 2,
          isNullable: false,
        },
        { name: 'invoiceImageUrl', type: 'text', isNullable: true },
        { name: 'invoicePublicId', type: 'text', isNullable: true },
        {
          name: 'referenceNumber',
          type: 'varchar',
          length: '255',
          isNullable: true,
        },
        {
          name: 'purchaseNumber',
          type: 'varchar',
          length: '30',
          isNullable: true,
        },
        timestampColumn('createdAt'),
      ], {
        uniques: [
          {
            name: 'UQ_59712045f2664aeb8a046928981',
            columnNames: ['purchaseNumber'],
          },
        ],
        indices: [
          {
            name: 'IDX_PURCHASES_REFERENCENUMBER',
            columnNames: ['referenceNumber'],
          },
          {
            name: 'IDX_PURCHASES_PURCHASEDATE',
            columnNames: ['purchaseDate'],
          },
        ],
      }),
    );

    await queryRunner.createTable(
      createTable(
        'product_images',
        [
          idColumn(),
          { name: 'url', type: 'varchar', isNullable: false },
          { name: 'publicId', type: 'varchar', isNullable: false },
          {
            name: 'type',
            type: 'enum',
            enum: ['main', 'detail', 'feedback'],
            isNullable: false,
          },
          {
            name: 'sortOrder',
            type: 'integer',
            isNullable: false,
            default: 0,
          },
          { name: 'productId', type: 'integer', isNullable: false },
        ],
        {
          foreignKeys: [
            {
              name: 'FK_b367708bf720c8dd62fc6833161',
              columnNames: ['productId'],
              referencedTableName: 'products',
              referencedColumnNames: ['id'],
              onDelete: 'CASCADE',
            },
          ],
          uniques: [
            {
              name: 'UQ_e6db74cb2571f16bd74d50cd417',
              columnNames: ['publicId'],
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable(
        'orders',
        [
          idColumn(),
          {
            name: 'orderNumber',
            type: 'varchar',
            length: '50',
            isNullable: true,
          },
          {
            name: 'orderId',
            type: 'varchar',
            length: '10',
            isNullable: false,
          },
          {
            name: 'customerName',
            type: 'varchar',
            length: '150',
            isNullable: false,
          },
          {
            name: 'phone',
            type: 'varchar',
            length: '30',
            isNullable: false,
          },
          { name: 'address', type: 'text', isNullable: false },
          {
            name: 'status',
            type: 'enum',
            enum: ['pending', 'delivered', 'cancelled'],
            isNullable: false,
            default: 'pending',
          },
          {
            name: 'totalAmount',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
          {
            name: 'deliveryCost',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
            default: '4',
          },
          {
            name: 'deliveryCharged',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
            default: '0',
          },
          {
            name: 'isPaymentReceived',
            type: 'boolean',
            isNullable: false,
            default: false,
          },
          {
            name: 'confirmedAt',
            type: 'timestamp',
            isNullable: true,
          },
          {
            name: 'deliveredAt',
            type: 'timestamp',
            isNullable: true,
          },
          timestampColumn('createdAt'),
          timestampColumn('updatedAt'),
          { name: 'adId', type: 'integer', isNullable: true },
        ],
        {
          foreignKeys: [
            {
              name: 'FK_c3bfdcc8175d4920b49b279fde2',
              columnNames: ['adId'],
              referencedTableName: 'ads',
              referencedColumnNames: ['id'],
              onDelete: 'SET NULL',
            },
          ],
          uniques: [
            {
              name: 'UQ_59b0c3b34ea0fa5562342f24143',
              columnNames: ['orderNumber'],
            },
          ],
          indices: [
            {
              name: 'IDX_ORDERS_STATUS_DELIVEREDAT',
              columnNames: ['status', 'deliveredAt'],
            },
            {
              name: 'IDX_ORDERS_ADID_STATUS',
              columnNames: ['adId', 'status'],
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable(
        'inventory_movements',
        [
          idColumn(),
          { name: 'productId', type: 'integer', isNullable: false },
          { name: 'quantityChange', type: 'integer', isNullable: false },
          {
            name: 'type',
            type: 'enum',
            enum: ['purchase', 'order', 'order_update', 'order_cancel'],
            isNullable: false,
          },
          {
            name: 'referenceId',
            type: 'integer',
            isNullable: true,
          },
          timestampColumn('createdAt'),
        ],
        {
          foreignKeys: [
            {
              name: 'FK_05715a7ea47e49653f164c0dd8c',
              columnNames: ['productId'],
              referencedTableName: 'products',
              referencedColumnNames: ['id'],
              onDelete: 'RESTRICT',
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable(
        'advertising_expenses',
        [
          idColumn(),
          { name: 'adId', type: 'integer', isNullable: false },
          {
            name: 'amount',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
          { name: 'date', type: 'date', isNullable: false },
          {
            name: 'platform',
            type: 'varchar',
            length: '100',
            isNullable: false,
          },
          { name: 'note', type: 'text', isNullable: true },
          timestampColumn('createdAt'),
        ],
        {
          foreignKeys: [
            {
              name: 'FK_aec4b80d1c21f04cc3552b87e76',
              columnNames: ['adId'],
              referencedTableName: 'ads',
              referencedColumnNames: ['id'],
              onDelete: 'CASCADE',
            },
          ],
          indices: [
            {
              name: 'IDX_ADVERTISING_EXPENSES_ADID_DATE',
              columnNames: ['adId', 'date'],
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable(
        'windsor_ad_daily_spend',
        [
          idColumn(),
          { name: 'adId', type: 'integer', isNullable: false },
          { name: 'date', type: 'date', isNullable: false },
          {
            name: 'amount',
            type: 'numeric',
            precision: 12,
            scale: 2,
            isNullable: false,
          },
        ],
        {
          foreignKeys: [
            {
              name: 'FK_8c5869de9fd4194b171b5958aaf',
              columnNames: ['adId'],
              referencedTableName: 'ads',
              referencedColumnNames: ['id'],
              onDelete: 'CASCADE',
            },
          ],
          indices: [
            {
              name: 'UQ_WINDSOR_AD_DAILY_SPEND_ADID_DATE',
              columnNames: ['adId', 'date'],
              isUnique: true,
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable(
        'order_items',
        [
          idColumn(),
          { name: 'productId', type: 'integer', isNullable: false },
          {
            name: 'productName',
            type: 'varchar',
            length: '150',
            isNullable: false,
          },
          { name: 'quantity', type: 'integer', isNullable: false },
          {
            name: 'unitCost',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
          {
            name: 'allocatedProfit',
            type: 'numeric',
            precision: 12,
            scale: 6,
            isNullable: false,
            default: '0',
          },
          {
            name: 'unitSalePrice',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
          { name: 'orderId', type: 'integer', isNullable: true },
        ],
        {
          foreignKeys: [
            {
              name: 'FK_f1d359a55923bb45b057fbdab0d',
              columnNames: ['orderId'],
              referencedTableName: 'orders',
              referencedColumnNames: ['id'],
              onDelete: 'CASCADE',
            },
            {
              name: 'FK_cdb99c05982d5191ac8465ac010',
              columnNames: ['productId'],
              referencedTableName: 'products',
              referencedColumnNames: ['id'],
              onDelete: 'SET NULL',
            },
          ],
        },
      ),
    );

    await queryRunner.createTable(
      createTable(
        'purchase_items',
        [
          idColumn(),
          { name: 'purchaseId', type: 'integer', isNullable: false },
          { name: 'productId', type: 'integer', isNullable: false },
          { name: 'quantity', type: 'integer', isNullable: false },
          {
            name: 'unitCost',
            type: 'numeric',
            precision: 10,
            scale: 2,
            isNullable: false,
          },
        ],
        {
          foreignKeys: [
            {
              name: 'FK_8bafbb5d45827a5d25f5cd3c6f3',
              columnNames: ['purchaseId'],
              referencedTableName: 'purchases',
              referencedColumnNames: ['id'],
              onDelete: 'CASCADE',
            },
            {
              name: 'FK_5b31a541ce1fc1f428db518efa4',
              columnNames: ['productId'],
              referencedTableName: 'products',
              referencedColumnNames: ['id'],
              onDelete: 'RESTRICT',
            },
          ],
        },
      ),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('purchase_items');
    await queryRunner.dropTable('order_items');
    await queryRunner.dropTable('windsor_ad_daily_spend');
    await queryRunner.dropTable('advertising_expenses');
    await queryRunner.dropTable('inventory_movements');
    await queryRunner.dropTable('orders');
    await queryRunner.dropTable('product_images');
    await queryRunner.dropTable('purchases');
    await queryRunner.dropTable('ads');
    await queryRunner.dropTable('products');
  }
}
