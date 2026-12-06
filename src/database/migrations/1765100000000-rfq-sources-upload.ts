import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * RFQ material sources: Purchase Order (reserved) and Upload File (Budgetary
 * RFQs: lines without a Material Master material), and the Material List
 * document section. Same DDL as data/rfq-sources-upload.sql.
 * Runs when DB_MIGRATIONS_RUN=true.
 */
export class RfqSourcesUpload1765100000000 implements MigrationInterface {
  name = 'RfqSourcesUpload1765100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`rfq_items\`
      MODIFY \`source\` enum('MATERIAL_REQUISITION','MATERIAL_MASTER','PURCHASE_ORDER','FILE_UPLOAD') NOT NULL DEFAULT 'MATERIAL_REQUISITION',
      MODIFY \`materialId\` varchar(36) NULL`);
    await queryRunner.query(`ALTER TABLE \`rfqs\`
      MODIFY \`materialSource\` enum('MATERIAL_REQUISITION','MATERIAL_MASTER','PURCHASE_ORDER','FILE_UPLOAD') NOT NULL DEFAULT 'MATERIAL_REQUISITION'`);
    await queryRunner.query(`ALTER TABLE \`rfq_documents\`
      MODIFY \`section\` enum('TERMS_AND_CONDITIONS','NON_DISCLOSURE_AGREEMENT','INSTRUCTIONS_TO_BIDDERS','SCOPE_ASSOCIATED',
        'TECHNICAL_SPECIFICATION','DRAWING_DATASHEET','MATERIAL_LIST','VENDOR_QUALIFICATION','ACKNOWLEDGEMENT') NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Only safe while no row uses the new values (and every line has a material).
    await queryRunner.query(`ALTER TABLE \`rfq_documents\`
      MODIFY \`section\` enum('TERMS_AND_CONDITIONS','NON_DISCLOSURE_AGREEMENT','INSTRUCTIONS_TO_BIDDERS','SCOPE_ASSOCIATED',
        'TECHNICAL_SPECIFICATION','DRAWING_DATASHEET','VENDOR_QUALIFICATION','ACKNOWLEDGEMENT') NOT NULL`);
    await queryRunner.query(`ALTER TABLE \`rfqs\`
      MODIFY \`materialSource\` enum('MATERIAL_REQUISITION','MATERIAL_MASTER') NOT NULL DEFAULT 'MATERIAL_REQUISITION'`);
    await queryRunner.query(`ALTER TABLE \`rfq_items\`
      MODIFY \`source\` enum('MATERIAL_REQUISITION','MATERIAL_MASTER') NOT NULL DEFAULT 'MATERIAL_REQUISITION',
      MODIFY \`materialId\` varchar(36) NOT NULL`);
  }
}
