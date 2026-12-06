import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Unique RFQ number prefix per project (project_masters.documentPrefix),
 * optional charges (rfq_vendor_other_charges.isOptional), Validate User
 * (bid_opening_credentials.validatedAt) and the vendor submissions an opening
 * releases (bid_opening_sessions.selectedVendorIds). Same DDL as
 * data/rfq-prefix-optional-charges-bid-opening.sql. Runs when DB_MIGRATIONS_RUN=true.
 */
export class RfqPrefixOptionalChargesBidOpening1765200000000 implements MigrationInterface {
  name = 'RfqPrefixOptionalChargesBidOpening1765200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`project_masters\`
      ADD COLUMN \`documentPrefix\` varchar(3) NULL AFTER \`code\`,
      ADD UNIQUE INDEX \`UQ_project_org_doc_prefix\` (\`organizationId\`, \`documentPrefix\`)`);
    await queryRunner.query('ALTER TABLE `rfq_vendor_other_charges` ADD COLUMN `isOptional` tinyint NOT NULL DEFAULT 0');
    await queryRunner.query('ALTER TABLE `bid_opening_credentials` ADD COLUMN `validatedAt` datetime NULL');
    await queryRunner.query('ALTER TABLE `bid_opening_sessions` ADD COLUMN `selectedVendorIds` json NULL');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `bid_opening_sessions` DROP COLUMN `selectedVendorIds`');
    await queryRunner.query('ALTER TABLE `bid_opening_credentials` DROP COLUMN `validatedAt`');
    await queryRunner.query('ALTER TABLE `rfq_vendor_other_charges` DROP COLUMN `isOptional`');
    await queryRunner.query('ALTER TABLE `project_masters` DROP INDEX `UQ_project_org_doc_prefix`, DROP COLUMN `documentPrefix`');
  }
}
