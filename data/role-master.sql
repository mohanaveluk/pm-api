-- ═══════════════════════════════════════════════════════════════════════════
-- Role Master: per-organization roles with codes, role type (internal /
-- external), unique guid, audit columns.
-- Run ONCE in production, after a backup, BEFORE starting the new API version.
-- (Development builds the columns with TypeORM synchronize.)
--
-- The data conversion is done by the API itself on start-up (RoleSeederService,
-- idempotent — safe on every start):
--   1. every organization gets its own copy of the built-in roles
--      (OrganizationAdmin, ProjectManager, ProcurementManager, DepartmentManager,
--      DisciplineLead, QAManager, WarehouseManager, User, ExternalUser, Vendor)
--      with its organizationId, codes 0001–0010 and new unique guids;
--   2. each organization's users are moved onto their organization's copy
--      (role_id and role_guid; the role names — and so the permissions — stay the same);
--   3. a shared row (organizationId NULL) no user points at any more is removed.
-- SuperAdmin stays the platform's shared role, and shared rows still used by
-- users without an organization stay until those users get one.
-- New organizations get their roles when they are registered.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. New columns
ALTER TABLE roles
  ADD COLUMN `organizationId` varchar(255) NULL,
  ADD COLUMN `code` varchar(20) NULL,
  ADD COLUMN `roleType` enum('INTERNAL','EXTERNAL') NOT NULL DEFAULT 'INTERNAL',
  ADD COLUMN `is_system` tinyint NOT NULL DEFAULT 0,
  ADD COLUMN `description` text NULL,
  ADD COLUMN `remarks` text NULL,
  ADD COLUMN `trackingId` varchar(30) NULL,
  ADD COLUMN `is_deleted` tinyint NOT NULL DEFAULT 0,
  ADD COLUMN `deletedAt` datetime NULL,
  ADD COLUMN `deletedBy` varchar(255) NULL,
  ADD COLUMN `createdBy` varchar(255) NULL,
  ADD COLUMN `updatedBy` varchar(255) NULL,
  ADD COLUMN `createdAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  ADD COLUMN `updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6);

-- 2. Codes are unique per organization; the guid is unique (the API addresses roles by it).
--    Check first that no guid is duplicated:  SELECT guid, COUNT(*) FROM roles GROUP BY guid HAVING COUNT(*) > 1;
ALTER TABLE roles ADD UNIQUE INDEX `IDX_role_org_code` (`organizationId`, `code`);
ALTER TABLE roles ADD UNIQUE INDEX `UQ_role_guid` (`guid`);

-- 3. The existing (shared) roles for external users.
UPDATE roles SET roleType = 'EXTERNAL' WHERE organizationId IS NULL AND name IN ('ExternalUser', 'Vendor');

-- 4. Workflow steps of roles (entityType ROLE). Keep the existing values and add ROLE:
--    check the current list first with:  SHOW COLUMNS FROM workflow_events LIKE 'entityType';
-- ALTER TABLE workflow_events MODIFY COLUMN `entityType`
--   enum('MATERIAL_REQUISITION','MR_REVIEW','MR_APPROVAL','RFQ','RFQ_APPROVAL','PURCHASE_ORDER','GOODS_RECEIPT',
--        'INVOICE','MATERIAL','VENDOR','PROJECT_ASSIGNMENT','ROLE') NOT NULL;

-- Check, after the API has started once:
-- SELECT o.organizationName, r.code, r.name, r.roleType, r.is_system, r.guid
--   FROM roles r LEFT JOIN organizations o ON o.id = r.organizationId
--   ORDER BY o.organizationName, r.code;
