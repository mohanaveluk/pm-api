import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The vendor's own Quotation Reference on its RFQ response:
 * rfq_vendors.quotationReference. Same DDL as data/rfq-vendor-quotation-reference.sql.
 * Runs when DB_MIGRATIONS_RUN=true. Idempotent: a column already added by
 * TypeORM synchronize (dev) or the SQL file is left as it is.
 */
export class RfqVendorQuotationReference1765700000000 implements MigrationInterface {
  name = 'RfqVendorQuotationReference1765700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('rfq_vendors', 'quotationReference')) return;
    await queryRunner.query('ALTER TABLE `rfq_vendors` ADD COLUMN `quotationReference` varchar(100) NULL');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('rfq_vendors', 'quotationReference'))) return;
    await queryRunner.query('ALTER TABLE `rfq_vendors` DROP COLUMN `quotationReference`');
  }
}
