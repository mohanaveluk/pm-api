import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * RFQ uploaded material lists: each uploaded line keeps the URL of the file it
 * was read from (rfq_items.materialListUrl). Same DDL as data/rfq-material-list-link.sql.
 * Runs when DB_MIGRATIONS_RUN=true. Idempotent: a database where TypeORM
 * synchronize (dev) or the SQL file already added the column is left as it is.
 */
export class RfqMaterialListLink1765300000000 implements MigrationInterface {
  name = 'RfqMaterialListLink1765300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('rfq_items', 'materialListUrl')) return;
    await queryRunner.query('ALTER TABLE `rfq_items` ADD COLUMN `materialListUrl` varchar(1000) NULL AFTER `materialId`');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('rfq_items', 'materialListUrl'))) return;
    await queryRunner.query('ALTER TABLE `rfq_items` DROP COLUMN `materialListUrl`');
  }
}
