import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Commercial Terms entered by each vendor in its RFQ response (RFQ-COM-001):
 * rfq_vendors.commercialTerms. Same DDL as data/rfq-vendor-commercial-terms.sql.
 * Runs when DB_MIGRATIONS_RUN=true. Idempotent: a column already added by
 * TypeORM synchronize (dev) or the SQL file is left as it is.
 */
export class RfqVendorCommercialTerms1765400000000 implements MigrationInterface {
  name = 'RfqVendorCommercialTerms1765400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('rfq_vendors', 'commercialTerms')) return;
    await queryRunner.query('ALTER TABLE `rfq_vendors` ADD COLUMN `commercialTerms` json NULL');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('rfq_vendors', 'commercialTerms'))) return;
    await queryRunner.query('ALTER TABLE `rfq_vendors` DROP COLUMN `commercialTerms`');
  }
}
