import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Unique RFQ number prefix per project (project_masters.documentPrefix),
 * optional charges (rfq_vendor_other_charges.isOptional), Validate User
 * (bid_opening_credentials.validatedAt) and the vendor submissions an opening
 * releases (bid_opening_sessions.selectedVendorIds). Same DDL as
 * data/rfq-prefix-optional-charges-bid-opening.sql. Runs when DB_MIGRATIONS_RUN=true.
 * Idempotent: what TypeORM synchronize (dev) or the SQL file already added is skipped.
 */
export class RfqPrefixOptionalChargesBidOpening1765200000000 implements MigrationInterface {
  name = 'RfqPrefixOptionalChargesBidOpening1765200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('project_masters', 'documentPrefix'))) {
      await queryRunner.query('ALTER TABLE `project_masters` ADD COLUMN `documentPrefix` varchar(3) NULL AFTER `code`');
    }
    if (!(await this.hasIndex(queryRunner, 'project_masters', 'UQ_project_org_doc_prefix'))) {
      await queryRunner.query('ALTER TABLE `project_masters` ADD UNIQUE INDEX `UQ_project_org_doc_prefix` (`organizationId`, `documentPrefix`)');
    }
    if (!(await queryRunner.hasColumn('rfq_vendor_other_charges', 'isOptional'))) {
      await queryRunner.query('ALTER TABLE `rfq_vendor_other_charges` ADD COLUMN `isOptional` tinyint NOT NULL DEFAULT 0');
    }
    if (!(await queryRunner.hasColumn('bid_opening_credentials', 'validatedAt'))) {
      await queryRunner.query('ALTER TABLE `bid_opening_credentials` ADD COLUMN `validatedAt` datetime NULL');
    }
    if (!(await queryRunner.hasColumn('bid_opening_sessions', 'selectedVendorIds'))) {
      await queryRunner.query('ALTER TABLE `bid_opening_sessions` ADD COLUMN `selectedVendorIds` json NULL');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('bid_opening_sessions', 'selectedVendorIds')) {
      await queryRunner.query('ALTER TABLE `bid_opening_sessions` DROP COLUMN `selectedVendorIds`');
    }
    if (await queryRunner.hasColumn('bid_opening_credentials', 'validatedAt')) {
      await queryRunner.query('ALTER TABLE `bid_opening_credentials` DROP COLUMN `validatedAt`');
    }
    if (await queryRunner.hasColumn('rfq_vendor_other_charges', 'isOptional')) {
      await queryRunner.query('ALTER TABLE `rfq_vendor_other_charges` DROP COLUMN `isOptional`');
    }
    if (await this.hasIndex(queryRunner, 'project_masters', 'UQ_project_org_doc_prefix')) {
      await queryRunner.query('ALTER TABLE `project_masters` DROP INDEX `UQ_project_org_doc_prefix`');
    }
    if (await queryRunner.hasColumn('project_masters', 'documentPrefix')) {
      await queryRunner.query('ALTER TABLE `project_masters` DROP COLUMN `documentPrefix`');
    }
  }

  private async hasIndex(queryRunner: QueryRunner, table: string, index: string): Promise<boolean> {
    const rows: Array<{ n: number | string }> = await queryRunner.query(
      'SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
      [table, index],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }
}
