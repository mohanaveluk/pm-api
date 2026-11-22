-- ═══════════════════════════════════════════════════════════════════════════
-- RFQ revisions, multiple vendors per revision, vendor responses, sharing
-- Run ONCE in production, after a backup, BEFORE starting the new API version.
-- (Development builds these with TypeORM synchronize.)
--
-- After the API starts, RfqLegacyMigrationService converts the existing RFQs
-- automatically (idempotent): one rfq_masters row per RFQ number, and each
-- single-vendor RFQ's vendor + its response copied into rfq_vendors and the
-- rfq_vendor_* tables. The old single-vendor columns/tables stay as they are.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. One row per RFQ number (all revisions share it)
CREATE TABLE `rfq_masters` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `code` varchar(20) NOT NULL,
  `rfqNumber` varchar(50) NOT NULL,
  `latestRevisionId` varchar(36) DEFAULT NULL,
  `latestRevisionNo` int NOT NULL DEFAULT '0',
  `is_deleted` tinyint NOT NULL DEFAULT '0',
  `createdBy` varchar(255) DEFAULT NULL,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_rfqm_org_code` (`organizationId`,`code`),
  UNIQUE KEY `UQ_rfqm_org_number` (`organizationId`,`rfqNumber`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Revisions on rfqs
ALTER TABLE rfqs
  ADD COLUMN `masterId` varchar(36) DEFAULT NULL,
  ADD COLUMN `isLatestRevision` tinyint NOT NULL DEFAULT 1,
  ADD COLUMN `previousRevisionId` varchar(36) DEFAULT NULL,
  ADD COLUMN `supersededAt` datetime DEFAULT NULL,
  MODIFY COLUMN `status` enum('DRAFT','ISSUED','ACKNOWLEDGED','DECLINED','QUOTED','COMPLETED','APPROVED','CANCELLED','SUPERSEDED') NOT NULL DEFAULT 'DRAFT';
-- Revisions share the RFQ code: the code is unique on rfq_masters instead.
ALTER TABLE rfqs DROP INDEX `UQ_rfq_org_code`;
ALTER TABLE rfqs ADD INDEX `IDX_rfq_org_code` (`organizationId`,`code`), ADD INDEX `IDX_rfq_master_rev` (`masterId`,`revisionNo`);
ALTER TABLE rfqs ADD CONSTRAINT `FK_7a234cd4b62e67b016ca88cddf8` FOREIGN KEY (`masterId`) REFERENCES `rfq_masters` (`id`) ON DELETE CASCADE;

-- 3. The vendors of each revision (status, RFQ email delivery, acknowledgement, response summary)
CREATE TABLE `rfq_vendors` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqId` varchar(255) NOT NULL,
  `vendorId` varchar(255) NOT NULL,
  `sequence` int NOT NULL DEFAULT '1',
  `status` enum('INVITED','ISSUED','ACKNOWLEDGED','DECLINED','RESPONDED') NOT NULL DEFAULT 'INVITED',
  `issuedAt` datetime DEFAULT NULL,
  `emailStatus` enum('NOT_SENT','PENDING','SENT','FAILED') NOT NULL DEFAULT 'NOT_SENT',
  `emailTo` varchar(255) DEFAULT NULL,
  `emailAttempts` int NOT NULL DEFAULT '0',
  `emailSentAt` datetime DEFAULT NULL,
  `emailLastAttemptAt` datetime DEFAULT NULL,
  `emailError` text,
  `participate` tinyint DEFAULT NULL,
  `willSubmitQuotation` tinyint DEFAULT NULL,
  `ackVendorName` varchar(200) DEFAULT NULL,
  `ackContactPerson` varchar(150) DEFAULT NULL,
  `ackEmail` varchar(150) DEFAULT NULL,
  `ackPhone` varchar(50) DEFAULT NULL,
  `acknowledgedBy` varchar(150) DEFAULT NULL,
  `acknowledgedAt` datetime DEFAULT NULL,
  `quotedCurrency` varchar(3) DEFAULT NULL,
  `respondedAt` datetime DEFAULT NULL,
  `respondedBy` varchar(255) DEFAULT NULL,
  `submissionCount` int NOT NULL DEFAULT '0',
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_rfqv_rfq_vendor` (`rfqId`,`vendorId`),
  KEY `IDX_rfqv_org_status` (`organizationId`,`status`),
  KEY `IDX_rfqv_vendor_status` (`vendorId`,`status`),
  CONSTRAINT `FK_33df9c32e4d0665c82c640f44c9` FOREIGN KEY (`rfqId`) REFERENCES `rfqs` (`id`) ON DELETE CASCADE,
  CONSTRAINT `FK_d5a3567e4f0db7408bd1ddefbf9` FOREIGN KEY (`vendorId`) REFERENCES `vendors` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. Each vendor's response
CREATE TABLE `rfq_vendor_item_quotes` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqVendorId` varchar(255) NOT NULL,
  `rfqItemId` varchar(255) NOT NULL,
  `bidStatus` enum('BID','NOT_TO_BID') DEFAULT NULL,
  `unitPrice` decimal(18,4) DEFAULT NULL,
  `totalPrice` decimal(18,4) DEFAULT NULL,
  `exchangeRate` decimal(18,6) DEFAULT NULL,
  `totalPriceUsd` decimal(18,4) DEFAULT NULL,
  `deliveryDuration` varchar(100) DEFAULT NULL,
  `remarks` text,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_rfqvq_vendor_item` (`rfqVendorId`,`rfqItemId`),
  KEY `IDX_rfqvq_item` (`rfqItemId`),
  CONSTRAINT `FK_59bf33441a3f640985dd374b46b` FOREIGN KEY (`rfqItemId`) REFERENCES `rfq_items` (`id`) ON DELETE CASCADE,
  CONSTRAINT `FK_fbf554afe9d53f83597fd775569` FOREIGN KEY (`rfqVendorId`) REFERENCES `rfq_vendors` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `rfq_vendor_other_charges` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqVendorId` varchar(255) NOT NULL,
  `sequence` int NOT NULL,
  `title` varchar(200) NOT NULL,
  `amount` decimal(18,4) NOT NULL,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `IDX_rfqvc_vendor` (`rfqVendorId`,`sequence`),
  CONSTRAINT `FK_b6c41f763efddee720cdf0e6144` FOREIGN KEY (`rfqVendorId`) REFERENCES `rfq_vendors` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `rfq_vendor_checklist_items` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqVendorId` varchar(255) NOT NULL,
  `section` enum('TECHNICAL','COMMERCIAL') NOT NULL,
  `key` varchar(50) NOT NULL,
  `label` varchar(200) NOT NULL,
  `sequence` int NOT NULL,
  `provided` tinyint DEFAULT NULL,
  `reason` text,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_rfqvk_vendor_key` (`rfqVendorId`,`key`),
  CONSTRAINT `FK_e12584bb43cb2b633430908efaf` FOREIGN KEY (`rfqVendorId`) REFERENCES `rfq_vendors` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `rfq_vendor_compliance_answers` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqVendorId` varchar(255) NOT NULL,
  `rfqComplianceId` varchar(255) NOT NULL,
  `vendorResponse` text,
  `compliant` tinyint DEFAULT NULL,
  `remarks` text,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_rfqva_vendor_compliance` (`rfqVendorId`,`rfqComplianceId`),
  KEY `IDX_rfqva_compliance` (`rfqComplianceId`),
  CONSTRAINT `FK_2894d23ded29504ba011fb88743` FOREIGN KEY (`rfqComplianceId`) REFERENCES `rfq_compliances` (`id`) ON DELETE CASCADE,
  CONSTRAINT `FK_74b9e8abe84c3deab5dedffe0da` FOREIGN KEY (`rfqVendorId`) REFERENCES `rfq_vendors` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `rfq_vendor_deviations` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqVendorId` varchar(255) NOT NULL,
  `category` enum('TECHNICAL','COMMERCIAL') NOT NULL DEFAULT 'TECHNICAL',
  `sequence` int NOT NULL,
  `sourceDeviationId` varchar(36) DEFAULT NULL,
  `clauseNo` varchar(50) NOT NULL,
  `rfqRequirement` text NOT NULL,
  `vendorDeviation` tinyint NOT NULL DEFAULT '0',
  `justification` text,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `IDX_rfqvd_vendor` (`rfqVendorId`,`category`,`sequence`),
  CONSTRAINT `FK_eb5560cfb9ca300f1a070f093d1` FOREIGN KEY (`rfqVendorId`) REFERENCES `rfq_vendors` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Qualification / acknowledgement documents belong to one vendor response
ALTER TABLE rfq_documents ADD COLUMN `rfqVendorId` varchar(36) DEFAULT NULL, ADD INDEX `IDX_rfqd_vendor` (`rfqVendorId`);

-- 5. Audit of shared vendor responses
CREATE TABLE `rfq_response_shares` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqId` varchar(255) NOT NULL,
  `rfqVendorId` varchar(255) NOT NULL,
  `includePrices` tinyint NOT NULL DEFAULT '0',
  `message` text,
  `recipients` json NOT NULL,
  `sharedBy` varchar(150) NOT NULL,
  `sharedByName` varchar(200) DEFAULT NULL,
  `sharedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `IDX_rfqs_vendor` (`rfqVendorId`),
  KEY `IDX_rfqs_rfq` (`rfqId`,`sharedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 6. Workflow action for New Version
ALTER TABLE workflow_events MODIFY COLUMN action enum('CREATED','UPDATED','SUBMITTED','RESUBMITTED','EDITED_IN_REVIEW','EDITED_IN_APPROVAL','REVIEWED','REVIEW_COMPLETED','APPROVED','APPROVAL_COMPLETED','RETURNED','REJECTED','CANCELLED','REQUESTED','DELETED','ASSIGNED','UNASSIGNED','ISSUED','REVISED','ACKNOWLEDGED','DECLINED','QUOTED','STATUS_CHANGED','LOCKED','NOTIFIED') NOT NULL;
