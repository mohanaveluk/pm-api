-- The vendor's own Quotation Reference on its RFQ response (entered on the Price Schedule tab).
-- Same as migration 1765700000000-rfq-vendor-quotation-reference. Run once; skip if the column exists.
ALTER TABLE `rfq_vendors` ADD COLUMN `quotationReference` varchar(100) NULL;
