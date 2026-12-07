-- RFQ "Upload File": each uploaded price-schedule line remembers the material list file it was read from,
-- so removing the file removes its lines. (Uploaded lines are also linked to the Material Master on save —
-- rfq_items.materialId, an existing column — and materials not found there are added to it.)
-- Dev databases get this through TypeORM synchronize; run this on production (or DB_MIGRATIONS_RUN=true runs
-- src/database/migrations/1765300000000-rfq-material-list-link.ts). Safe to run once.
ALTER TABLE `rfq_items`
  ADD COLUMN `materialListUrl` varchar(1000) NULL AFTER `materialId`;
