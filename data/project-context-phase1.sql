-- Project-Centric Application Context — phase 1 (project selection + active project context)
-- Same change as src/database/migrations/1765000000000-project-context-phase1.ts; run one or the other.
-- Dev databases get this table from TypeORM synchronize.

CREATE TABLE IF NOT EXISTS `project_access_audit_logs` (
  `id` varchar(36) NOT NULL,
  `organizationId` varchar(36) NOT NULL,
  `projectId` varchar(36) DEFAULT NULL,
  `previousProjectId` varchar(36) DEFAULT NULL,
  `userId` varchar(36) DEFAULT NULL,
  `userEmail` varchar(255) DEFAULT NULL,
  `eventType` enum('PROJECT_LIST_VIEWED','PROJECT_SELECTED','PROJECT_SWITCHED','PROJECT_ACCESS_DENIED') NOT NULL,
  `accessGranted` tinyint NOT NULL DEFAULT '1',
  `denialReason` varchar(255) DEFAULT NULL,
  `resource` varchar(255) DEFAULT NULL,
  `ipAddress` varchar(64) DEFAULT NULL,
  `userAgent` varchar(500) DEFAULT NULL,
  `occurredAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `IDX_paal_user` (`userId`),
  KEY `IDX_paal_org_project` (`organizationId`,`projectId`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Optional hardening: the application account only inserts and reads this table.
-- REVOKE UPDATE, DELETE ON `project_access_audit_logs` FROM '<app_user>'@'%';
