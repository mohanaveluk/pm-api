-- Unique RFQ number prefix per project, optional charges in the price schedule, and bid opening with
-- Validate User + the sign-in password and a choice of vendor submissions.
-- Dev databases get these through TypeORM synchronize; run this on production (or DB_MIGRATIONS_RUN=true runs
-- src/database/migrations/1765200000000-rfq-prefix-optional-charges-bid-opening.ts). Safe to run once.

-- Project document prefix (RFQ ONG0000001): assigned with the project's first number, unique in the organization.
-- Projects that already have RFQs keep their prefix (it is worked out from their numbers when first needed).
ALTER TABLE `project_masters`
  ADD COLUMN `documentPrefix` varchar(3) NULL AFTER `code`,
  ADD UNIQUE INDEX `UQ_project_org_doc_prefix` (`organizationId`, `documentPrefix`);

-- Optional charges: quoted on their own, never part of the quotation total.
ALTER TABLE `rfq_vendor_other_charges`
  ADD COLUMN `isOptional` tinyint NOT NULL DEFAULT 0;

-- Validate User (once, by an email code); openings are authorized with the sign-in password.
-- passwordHash / passwordSetAt / resetTicket* of the earlier separate password stay, unused (a user who had one counts as validated).
ALTER TABLE `bid_opening_credentials`
  ADD COLUMN `validatedAt` datetime NULL;

-- The vendor submissions (rfq_vendors ids) an opening releases; NULL on older sessions = every submission.
ALTER TABLE `bid_opening_sessions`
  ADD COLUMN `selectedVendorIds` json NULL;
