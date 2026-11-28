-- ═══════════════════════════════════════════════════════════════════════════
-- MR balances, RFQ lines from the Material Master, other-charge descriptions,
-- additional vendor-qualification requirements.
-- Run ONCE in production, after a backup, BEFORE starting the new API version.
-- (Development builds these with TypeORM synchronize.)
--
-- Backward compatible: every new column is nullable or has a default, and the
-- existing RFQ lines are all requisition lines (source defaults to
-- MATERIAL_REQUISITION). No data has to be converted.
--
-- Quantity allocation needs NO new table: an MR line's "In Progress" is worked
-- out from the rfq_items of issued revisions (status ISSUED / COMPLETED /
-- APPROVED, plus the legacy ACKNOWLEDGED / QUOTED), so drafts reserve nothing
-- and cancelled / superseded revisions release automatically. The audit trail
-- of each reservation / release is written to workflow_events (ISSUED and
-- STATUS_CHANGED metadata).
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Price-schedule lines: source, and the requisition reference becomes optional
--    (a Material Master line has none).
ALTER TABLE rfq_items
  ADD COLUMN `source` enum('MATERIAL_REQUISITION','MATERIAL_MASTER') NOT NULL DEFAULT 'MATERIAL_REQUISITION' AFTER `lineNumber`,
  MODIFY COLUMN `requisitionId` varchar(36) NULL,
  MODIFY COLUMN `mrNumber` varchar(50) NULL,
  MODIFY COLUMN `requisitionItemId` varchar(36) NULL,
  MODIFY COLUMN `mrQuantity` decimal(18,3) NULL;

-- 2. Other charges: optional description per charge.
ALTER TABLE rfq_vendor_other_charges
  ADD COLUMN `description` varchar(1000) NULL AFTER `title`;

-- 3. Vendor qualification: the buyer's additional qualification documents (free text).
ALTER TABLE rfqs
  ADD COLUMN `additionalQualificationRequirements` text NULL;

-- 4. Faster balance look-ups (sum of reserved quantity per requisition line).
--    IDX_rfqi_requisition_item (requisitionItemId) already exists.


-- 5. The RFQ's material source (RFQ Letter): every price-schedule line follows it.
--    Existing RFQs were all raised from requisitions.
ALTER TABLE rfqs
  ADD COLUMN `materialSource` enum('MATERIAL_REQUISITION','MATERIAL_MASTER') NOT NULL DEFAULT 'MATERIAL_REQUISITION' AFTER `ndaScope`;

-- Check
SELECT source, COUNT(*) FROM rfq_items GROUP BY source;
