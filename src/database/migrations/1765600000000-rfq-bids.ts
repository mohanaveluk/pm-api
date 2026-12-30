import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bids: the rfq_bids table — one bid record per vendor submission and bid type
 * (Technical and Commercial RFQs: two). Same DDL as data/rfq-bids.sql. Runs
 * when DB_MIGRATIONS_RUN=true. Idempotent: skipped when synchronize (dev) or
 * the SQL file already created it. Records for quotations submitted before
 * this change are created by the API the first time Bids is opened.
 */
export class RfqBids1765600000000 implements MigrationInterface {
  name = 'RfqBids1765600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('rfq_bids')) return;
    await queryRunner.query(
      'CREATE TABLE `rfq_bids` ('
      + '`id` varchar(36) NOT NULL, '
      + '`organizationId` varchar(255) NOT NULL, '
      + '`rfqId` varchar(255) NOT NULL, '
      + '`rfqVendorId` varchar(255) NOT NULL, '
      + '`vendorId` varchar(255) NOT NULL, '
      + "`bidType` enum('TECHNICAL','COMMERCIAL','BUDGETARY') NOT NULL, "
      + '`priced` tinyint NOT NULL DEFAULT 0, '
      + '`bidNumber` varchar(30) NOT NULL, '
      + "`status` enum('SUBMITTED','IN_EVALUATION') NOT NULL DEFAULT 'SUBMITTED', "
      + '`submittedAt` datetime NOT NULL, '
      + '`submissionCount` int NOT NULL DEFAULT 1, '
      + '`sentForEvaluationAt` datetime NULL, '
      + '`sentForEvaluationBy` varchar(150) NULL, '
      + '`createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), '
      + '`updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), '
      + 'UNIQUE INDEX `UQ_rfqbid_vendor_type` (`rfqVendorId`, `bidType`), '
      + 'UNIQUE INDEX `UQ_rfqbid_number` (`organizationId`, `bidNumber`), '
      + 'INDEX `IDX_rfqbid_org_rfq` (`organizationId`, `rfqId`), '
      + 'PRIMARY KEY (`id`), '
      + 'CONSTRAINT `FK_rfqbid_rfq` FOREIGN KEY (`rfqId`) REFERENCES `rfqs`(`id`) ON DELETE CASCADE, '
      + 'CONSTRAINT `FK_rfqbid_rfq_vendor` FOREIGN KEY (`rfqVendorId`) REFERENCES `rfq_vendors`(`id`) ON DELETE CASCADE'
      + ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('rfq_bids')) await queryRunner.query('DROP TABLE `rfq_bids`');
  }
}
