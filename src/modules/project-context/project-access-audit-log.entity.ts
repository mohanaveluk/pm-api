import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { ProjectAccessEvent } from './project-context.enums';

/**
 * Append-only record of project selection, switching and refused project
 * access. Written by ProjectContextService.record (insert only, never updated
 * or deleted from the API). Holds no tokens or secrets.
 */
@Entity('project_access_audit_logs')
@Index('IDX_paal_org_project', ['organizationId', 'projectId'])
@Index('IDX_paal_user', ['userId'])
export class ProjectAccessAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  organizationId: string;

  @Column({ type: 'varchar', length: 36, nullable: true })
  projectId: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  previousProjectId: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  userEmail: string | null;

  @Column({ type: 'enum', enum: ProjectAccessEvent })
  eventType: ProjectAccessEvent;

  @Column({ default: true })
  accessGranted: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  denialReason: string | null;

  /** The request that was refused (method + path), for PROJECT_ACCESS_DENIED. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  resource: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ipAddress: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  userAgent: string | null;

  @CreateDateColumn()
  occurredAt: Date;
}
