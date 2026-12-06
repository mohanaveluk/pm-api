-- ─────────────────────────────────────────────────────────────────────────────
-- Sealed bid & Bid Opening — phase 1 (production — TypeORM synchronize is off)
--
--  1. bid_opening_credentials — the Bid Opening Authorization Password of each
--     authorized bid opener, separate from the sign-in password. Holds only
--     hashes (bcrypt password; keyed SHA-256 of the one-time code and of the
--     short-lived reset ticket), the lockout counters and the code limits.
--  2. rfq_access_audit_logs — append-only audit of RFQ views, PDF downloads,
--     price access and every bid-opening step (no secrets, no prices).
--
-- No change to workflow_events: BID_OPENING (entityType) and CREATED /
-- APPROVED / OPENED / CANCELLED (action) already exist.
--
-- Optional: BID_OPENING_OTP_KEY in the API environment keys the one-time code
-- hashes; when absent JWT_SECRET is used.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS `bid_opening_credentials` (
  `id`                   varchar(36)  NOT NULL,
  `userId`               varchar(36)  NOT NULL,
  `passwordHash`         varchar(255) DEFAULT NULL,
  `passwordSetAt`        datetime     DEFAULT NULL,
  `failedAttempts`       int          NOT NULL DEFAULT 0,
  `lockedUntil`          datetime     DEFAULT NULL,
  `lastAuthorizedAt`     datetime     DEFAULT NULL,
  `otpHash`              varchar(64)  DEFAULT NULL,
  `otpExpiresAt`         datetime     DEFAULT NULL,
  `otpAttempts`          int          NOT NULL DEFAULT 0,
  `otpSentAt`            datetime     DEFAULT NULL,
  `otpRequestCount`      int          NOT NULL DEFAULT 0,
  `otpWindowStartedAt`   datetime     DEFAULT NULL,
  `resetTicketHash`      varchar(64)  DEFAULT NULL,
  `resetTicketExpiresAt` datetime     DEFAULT NULL,
  `createdAt`            datetime(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updatedAt`            datetime(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `UQ_boc_user` (`userId`),
  CONSTRAINT `FK_boc_user` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `rfq_access_audit_logs` (
  `id`               varchar(36)  NOT NULL,
  `organizationId`   varchar(36)  NOT NULL,
  `rfqId`            varchar(36)  DEFAULT NULL,
  `projectId`        varchar(36)  DEFAULT NULL,
  `vendorId`         varchar(36)  DEFAULT NULL,
  `userId`           varchar(36)  DEFAULT NULL,
  `userType`         varchar(10)  DEFAULT NULL,
  `userEmail`        varchar(255) DEFAULT NULL,
  `eventType`        enum('RFQ_OPENED','RFQ_PDF_DOWNLOADED','PRICES_VIEWED','PRICES_RESTRICTED','BID_OPENING_VIEWED',
                          'AUTHORIZATION_SUCCEEDED','AUTHORIZATION_FAILED','PRICES_RELEASED','BID_OPENING_CANCELLED',
                          'OTP_REQUESTED','OTP_VERIFIED','OTP_FAILED','BID_PASSWORD_SET','UNAUTHORIZED_ACCESS') NOT NULL,
  `resourceType`     varchar(40)  DEFAULT NULL,
  `resourceId`       varchar(36)  DEFAULT NULL,
  `sealedBid`        tinyint      DEFAULT NULL,
  `bidOpeningStatus` varchar(20)  DEFAULT NULL,
  `pricesVisible`    tinyint      DEFAULT NULL,
  `accessGranted`    tinyint      NOT NULL DEFAULT 1,
  `denialReason`     varchar(255) DEFAULT NULL,
  `ipAddress`        varchar(64)  DEFAULT NULL,
  `userAgent`        varchar(255) DEFAULT NULL,
  `metadata`         json         DEFAULT NULL,
  `accessedAt`       datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `IDX_raal_rfq` (`organizationId`, `rfqId`, `accessedAt`),
  KEY `IDX_raal_user` (`organizationId`, `userId`, `accessedAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Optional hardening: make the audit table append-only for the application
-- account (replace pm_app with the API's MySQL user):
--   REVOKE UPDATE, DELETE ON rfq_access_audit_logs FROM 'pm_app'@'%';

-- Data check: sealed-bid RFQs whose type of bid is not Commercial /
-- Technical and Commercial (new rule). Drafts are blocked from issue until
-- fixed; issued ones keep working but should be reviewed:
--   SELECT id, rfqNumber, revisionNo, status, ndaScope FROM rfqs
--    WHERE sealedBid = 1 AND (ndaScope IS NULL OR ndaScope NOT IN ('COMMERCIAL','TECHNICAL_AND_COMMERCIAL'));
