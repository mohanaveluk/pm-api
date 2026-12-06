import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Project-Centric Application Context — phase 1: the append-only project
 * access audit (selection, switching, refused project access).
 * Same DDL as data/project-context-phase1.sql. Runs when DB_MIGRATIONS_RUN=true.
 */
export class ProjectContextPhase11765000000000 implements MigrationInterface {
  name = 'ProjectContextPhase11765000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`project_access_audit_logs\` (
        \`id\` varchar(36) NOT NULL,
        \`organizationId\` varchar(36) NOT NULL,
        \`projectId\` varchar(36) DEFAULT NULL,
        \`previousProjectId\` varchar(36) DEFAULT NULL,
        \`userId\` varchar(36) DEFAULT NULL,
        \`userEmail\` varchar(255) DEFAULT NULL,
        \`eventType\` enum('PROJECT_LIST_VIEWED','PROJECT_SELECTED','PROJECT_SWITCHED','PROJECT_ACCESS_DENIED') NOT NULL,
        \`accessGranted\` tinyint NOT NULL DEFAULT '1',
        \`denialReason\` varchar(255) DEFAULT NULL,
        \`resource\` varchar(255) DEFAULT NULL,
        \`ipAddress\` varchar(64) DEFAULT NULL,
        \`userAgent\` varchar(500) DEFAULT NULL,
        \`occurredAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        KEY \`IDX_paal_user\` (\`userId\`),
        KEY \`IDX_paal_org_project\` (\`organizationId\`,\`projectId\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `project_access_audit_logs`');
  }
}
