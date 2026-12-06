-- ═══════════════════════════════════════════════════════════════════════════
-- Bid Opening Authorizers, Authorized User Security and User Preferences.
-- Run ONCE in production, after a backup, BEFORE starting the new API version.
-- (Development builds these tables with TypeORM synchronize.)
--
-- New tables
--   bid_opening_authorizations        one authorization per project (soft delete)
--   bid_opening_authorized_users      internal / external users authorized for it
--   authorized_user_accounts          external bid opener security data: activation /
--                                     reset token SHA-256 hashes (never the tokens),
--                                     lockout counters — passwords stay in user.password (bcrypt)
--   bid_opening_sessions              sealed-bid opening sessions per RFQ (optimistic version)
--   bid_opening_session_participants  who authenticated into a session, when, from where
--   user_preferences                  one row per user (defaults when no row)
--
-- Done by the API itself on start-up (RoleSeederService, idempotent):
--   every organization gets the built-in EXTERNAL role "BidOpener" with its next role code.
-- External bid openers are rows in `user` with is_internal = 0 and that role.
-- ═══════════════════════════════════════════════════════════════════════════

SET NAMES utf8mb4;

-- bid_opening_authorizations
CREATE TABLE IF NOT EXISTS `bid_opening_authorizations` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `projectId` varchar(36) NOT NULL,
  `minimumRequiredParticipants` int NOT NULL DEFAULT '3',
  `requireMinimumParticipants` tinyint NOT NULL DEFAULT '1',
  `requireAllAssignedUsers` tinyint NOT NULL DEFAULT '0',
  `validFrom` date NOT NULL,
  `validUntil` date DEFAULT NULL,
  `status` enum('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `remarks` text,
  `trackingId` varchar(30) DEFAULT NULL,
  `is_deleted` tinyint NOT NULL DEFAULT '0',
  `deletedAt` datetime DEFAULT NULL,
  `deletedBy` varchar(255) DEFAULT NULL,
  `createdBy` varchar(255) DEFAULT NULL,
  `updatedBy` varchar(255) DEFAULT NULL,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `IDX_boa_org_status` (`organizationId`,`status`),
  KEY `IDX_boa_org_project` (`organizationId`,`projectId`),
  KEY `FK_boa_project` (`projectId`),
  CONSTRAINT `FK_boa_project` FOREIGN KEY (`projectId`) REFERENCES `project_masters` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `FK_boa_organization` FOREIGN KEY (`organizationId`) REFERENCES `organizations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- bid_opening_authorized_users
CREATE TABLE IF NOT EXISTS `bid_opening_authorized_users` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `authorizationId` varchar(36) NOT NULL,
  `projectId` varchar(36) NOT NULL,
  `userType` enum('INTERNAL','EXTERNAL') NOT NULL,
  `userId` varchar(36) NOT NULL,
  `email` varchar(255) NOT NULL,
  `authorizationRole` enum('BID_OPENER') NOT NULL DEFAULT 'BID_OPENER',
  `status` enum('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `invitationStatus` enum('PENDING','SENT','ACTIVATED','FAILED','NOT_REQUIRED') NOT NULL DEFAULT 'PENDING',
  `invitationError` varchar(1000) DEFAULT NULL,
  `invitationSentAt` datetime DEFAULT NULL,
  `assignedBy` varchar(255) NOT NULL,
  `assignedAt` datetime NOT NULL,
  `activatedAt` datetime DEFAULT NULL,
  `validFrom` date NOT NULL,
  `validUntil` date DEFAULT NULL,
  `deactivatedBy` varchar(255) DEFAULT NULL,
  `deactivatedAt` datetime DEFAULT NULL,
  `remarks` text,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_boau_authorization_user` (`authorizationId`,`userId`),
  KEY `IDX_boau_user` (`userId`),
  KEY `IDX_boau_project_user` (`projectId`,`userId`),
  CONSTRAINT `FK_boau_user` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `FK_boau_authorization` FOREIGN KEY (`authorizationId`) REFERENCES `bid_opening_authorizations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- authorized_user_accounts
CREATE TABLE IF NOT EXISTS `authorized_user_accounts` (
  `id` varchar(36) NOT NULL,
  `userId` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `companyName` varchar(255) DEFAULT NULL,
  `designation` varchar(150) DEFAULT NULL,
  `country` varchar(100) DEFAULT NULL,
  `activationTokenHash` varchar(64) DEFAULT NULL,
  `activationTokenExpiry` datetime DEFAULT NULL,
  `activationSentAt` datetime DEFAULT NULL,
  `activatedAt` datetime DEFAULT NULL,
  `resetTokenHash` varchar(64) DEFAULT NULL,
  `resetTokenExpiry` datetime DEFAULT NULL,
  `resetRequestCount` int NOT NULL DEFAULT '0',
  `resetWindowStartedAt` datetime DEFAULT NULL,
  `passwordChangedAt` datetime DEFAULT NULL,
  `failedAttempts` int NOT NULL DEFAULT '0',
  `lockedUntil` datetime DEFAULT NULL,
  `lastLoginAt` datetime DEFAULT NULL,
  `createdBy` varchar(255) DEFAULT NULL,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_aua_user` (`userId`),
  KEY `IDX_aua_reset` (`resetTokenHash`),
  KEY `IDX_aua_activation` (`activationTokenHash`),
  CONSTRAINT `FK_aua_user` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- bid_opening_sessions
CREATE TABLE IF NOT EXISTS `bid_opening_sessions` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(255) NOT NULL,
  `rfqId` varchar(36) NOT NULL,
  `projectId` varchar(36) NOT NULL,
  `authorizationId` varchar(36) NOT NULL,
  `status` enum('IN_PROGRESS','OPENED','CANCELLED') NOT NULL DEFAULT 'IN_PROGRESS',
  `requiredParticipants` int NOT NULL,
  `startedBy` varchar(255) NOT NULL,
  `startedAt` datetime NOT NULL,
  `openedBy` varchar(255) DEFAULT NULL,
  `openedAt` datetime DEFAULT NULL,
  `trackingId` varchar(30) DEFAULT NULL,
  `version` int NOT NULL,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `IDX_bos_rfq` (`rfqId`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- bid_opening_session_participants
CREATE TABLE IF NOT EXISTS `bid_opening_session_participants` (
  `id` varchar(36) NOT NULL,
  `sessionId` varchar(36) NOT NULL,
  `userId` varchar(36) NOT NULL,
  `authorizedUserId` varchar(36) NOT NULL,
  `email` varchar(255) NOT NULL,
  `name` varchar(255) NOT NULL,
  `userType` varchar(10) NOT NULL,
  `authenticatedAt` datetime NOT NULL,
  `ipAddress` varchar(64) DEFAULT NULL,
  `userAgent` varchar(255) DEFAULT NULL,
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_bosp_session_user` (`sessionId`,`userId`),
  CONSTRAINT `FK_bosp_session` FOREIGN KEY (`sessionId`) REFERENCES `bid_opening_sessions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- user_preferences
CREATE TABLE IF NOT EXISTS `user_preferences` (
  `id` varchar(36) NOT NULL,
  `userId` varchar(36) NOT NULL,
  `autoSaveEnabled` tinyint NOT NULL DEFAULT '0',
  `navigationTheme` varchar(30) NOT NULL DEFAULT 'default',
  `applicationTheme` varchar(10) NOT NULL DEFAULT 'system',
  `language` varchar(10) NOT NULL DEFAULT 'en',
  `dateFormat` varchar(12) NOT NULL DEFAULT 'DD/MM/YYYY',
  `timeFormat` varchar(3) NOT NULL DEFAULT '12h',
  `timeZone` varchar(64) NOT NULL DEFAULT 'UTC',
  `defaultLandingPage` varchar(20) NOT NULL DEFAULT 'dashboard',
  `defaultPageSize` int NOT NULL DEFAULT '25',
  `tableDensity` varchar(12) NOT NULL DEFAULT 'comfortable',
  `sidebarBehavior` varchar(10) NOT NULL DEFAULT 'remember',
  `inAppNotifications` tinyint NOT NULL DEFAULT '1',
  `emailNotifications` tinyint NOT NULL DEFAULT '1',
  `assignmentNotifications` tinyint NOT NULL DEFAULT '1',
  `approvalNotifications` tinyint NOT NULL DEFAULT '1',
  `rfqNotifications` tinyint NOT NULL DEFAULT '1',
  `bidOpeningNotifications` tinyint NOT NULL DEFAULT '1',
  `reminderNotifications` tinyint NOT NULL DEFAULT '1',
  `fontSize` varchar(8) NOT NULL DEFAULT 'medium',
  `reducedMotion` tinyint NOT NULL DEFAULT '0',
  `highContrast` tinyint NOT NULL DEFAULT '0',
  `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_user_preferences_user` (`userId`),
  CONSTRAINT `FK_user_preferences_user` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Workflow audit: new entity types and the OPENED action
ALTER TABLE workflow_events
  MODIFY COLUMN `entityType` enum('MATERIAL_REQUISITION','MR_REVIEW','MR_APPROVAL','RFQ','RFQ_APPROVAL','PURCHASE_ORDER','GOODS_RECEIPT','INVOICE','MATERIAL','VENDOR','PROJECT_ASSIGNMENT','ROLE','BID_OPENING_AUTHORIZATION','BID_OPENING') NOT NULL,
  MODIFY COLUMN `action` enum('CREATED','UPDATED','SUBMITTED','RESUBMITTED','EDITED_IN_REVIEW','EDITED_IN_APPROVAL','REVIEWED','REVIEW_COMPLETED','APPROVED','APPROVAL_COMPLETED','RETURNED','REJECTED','CANCELLED','REQUESTED','DELETED','ASSIGNED','UNASSIGNED','ISSUED','REVISED','ACKNOWLEDGED','DECLINED','QUOTED','STATUS_CHANGED','OPENED','LOCKED','NOTIFIED') NOT NULL;

-- Check
-- SELECT COUNT(*) FROM bid_opening_authorizations;           -- 0
-- SELECT name, code, roleType FROM roles WHERE name = 'BidOpener';  -- one row per organization after the API starts

-- Rollback (only before any data is entered)
-- DROP TABLE bid_opening_session_participants, bid_opening_sessions, bid_opening_authorized_users,
--            bid_opening_authorizations, authorized_user_accounts, user_preferences;
