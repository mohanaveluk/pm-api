-- RFQ material sources (Purchase Order reserved, Upload File for Budgetary RFQs) and the Material List document section.
-- Dev databases get these through TypeORM synchronize; run this on production (or DB_MIGRATIONS_RUN=true runs
-- src/database/migrations/1765100000000-rfq-sources-upload.ts). Safe to run once; existing rows keep their values.
--
-- Per-project RFQ numbers (ANT0000001) need no schema change: they use master_code_counters with the key 'RFQ_NO:<projectId>'.

-- Price-schedule line source + lines without a Material Master material (uploaded material list).
ALTER TABLE `rfq_items`
  MODIFY `source` enum('MATERIAL_REQUISITION','MATERIAL_MASTER','PURCHASE_ORDER','FILE_UPLOAD') NOT NULL DEFAULT 'MATERIAL_REQUISITION',
  MODIFY `materialId` varchar(36) NULL;

-- The RFQ's material source.
ALTER TABLE `rfqs`
  MODIFY `materialSource` enum('MATERIAL_REQUISITION','MATERIAL_MASTER','PURCHASE_ORDER','FILE_UPLOAD') NOT NULL DEFAULT 'MATERIAL_REQUISITION';

-- Uploaded material list (Excel / PDF) of a Budgetary RFQ.
ALTER TABLE `rfq_documents`
  MODIFY `section` enum('TERMS_AND_CONDITIONS','NON_DISCLOSURE_AGREEMENT','INSTRUCTIONS_TO_BIDDERS','SCOPE_ASSOCIATED',
    'TECHNICAL_SPECIFICATION','DRAWING_DATASHEET','MATERIAL_LIST','VENDOR_QUALIFICATION','ACKNOWLEDGEMENT') NOT NULL;
