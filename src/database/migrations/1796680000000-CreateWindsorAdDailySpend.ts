import type { MigrationInterface, QueryRunner } from 'typeorm';
import { Table, TableIndex } from 'typeorm';

export class CreateWindsorAdDailySpend1796680000000
  implements MigrationInterface
{
  name = 'CreateWindsorAdDailySpend1796680000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      new Table({
        name: 'windsor_ad_daily_spend',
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
            name: 'date',
            type: 'date',
            isNullable: false,
          },
          {
            name: 'amount',
            type: 'numeric',
            precision: 12,
            scale: 2,
            isNullable: false,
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
    );

    await queryRunner.createIndex(
      'windsor_ad_daily_spend',
      new TableIndex({
        name: 'UQ_WINDSOR_AD_DAILY_SPEND_ADID_DATE',
        columnNames: ['adId', 'date'],
        isUnique: true,
      }),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropIndex(
      'windsor_ad_daily_spend',
      'UQ_WINDSOR_AD_DAILY_SPEND_ADID_DATE',
    );
    await queryRunner.dropTable('windsor_ad_daily_spend');
  }
}
