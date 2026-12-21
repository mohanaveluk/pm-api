import { MigrationInterface, QueryRunner } from 'typeorm';

const SECTIONS_WITH_TECHNICAL = "'TERMS_AND_CONDITIONS','NON_DISCLOSURE_AGREEMENT','INSTRUCTIONS_TO_BIDDERS','SCOPE_ASSOCIATED',"
  + "'TECHNICAL_SPECIFICATION','DRAWING_DATASHEET','MATERIAL_LIST','VENDOR_QUALIFICATION','ACKNOWLEDGEMENT','VENDOR_TECHNICAL'";
const SECTIONS_BEFORE = "'TERMS_AND_CONDITIONS','NON_DISCLOSURE_AGREEMENT','INSTRUCTIONS_TO_BIDDERS','SCOPE_ASSOCIATED',"
  + "'TECHNICAL_SPECIFICATION','DRAWING_DATASHEET','MATERIAL_LIST','VENDOR_QUALIFICATION','ACKNOWLEDGEMENT'";

/**
 * Vendor quotation: Vendor Technical Documents (rfq_documents section
 * VENDOR_TECHNICAL with an optional shortDescription) and the Additional Terms
 * of the vendor's Commercial Terms (rfq_vendors.additionalTerms). Same DDL as
 * data/rfq-vendor-technical-docs-additional-terms.sql. Runs when
 * DB_MIGRATIONS_RUN=true. Idempotent: what synchronize (dev) or the SQL file
 * already added is skipped (re-stating the enum is harmless).
 */
export class RfqVendorTechnicalDocsAdditionalTerms1765500000000 implements MigrationInterface {
  name = 'RfqVendorTechnicalDocsAdditionalTerms1765500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `rfq_documents` MODIFY `section` enum(' + SECTIONS_WITH_TECHNICAL + ') NOT NULL');
    if (!(await queryRunner.hasColumn('rfq_documents', 'shortDescription'))) {
      await queryRunner.query('ALTER TABLE `rfq_documents` ADD COLUMN `shortDescription` varchar(500) NULL');
    }
    if (!(await queryRunner.hasColumn('rfq_vendors', 'additionalTerms'))) {
      await queryRunner.query('ALTER TABLE `rfq_vendors` ADD COLUMN `additionalTerms` json NULL');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('rfq_vendors', 'additionalTerms')) {
      await queryRunner.query('ALTER TABLE `rfq_vendors` DROP COLUMN `additionalTerms`');
    }
    if (await queryRunner.hasColumn('rfq_documents', 'shortDescription')) {
      await queryRunner.query('ALTER TABLE `rfq_documents` DROP COLUMN `shortDescription`');
    }
    // Only safe while no row uses VENDOR_TECHNICAL.
    await queryRunner.query('ALTER TABLE `rfq_documents` MODIFY `section` enum(' + SECTIONS_BEFORE + ') NOT NULL');
  }
}
