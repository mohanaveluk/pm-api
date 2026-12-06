import { Entity, Column, PrimaryGeneratedColumn, OneToMany, Index, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import { User } from './user.entity';
import { RoleType } from '../../role/enums/role-type.enum';

// A role a user is given. Every role belongs to an organization and has a
// per-organization code (0001, 0002, …):
// - Built-in roles (isSystem): each organization's copy of the roles the
//   application's permissions are written against (OrganizationAdmin,
//   ProcurementManager, ExternalUser, …) — seeded for every organization
//   (RoleSeederService); they can be described but not renamed or removed.
// - Roles created by the organization's administrator in the Role Master.
// The only role left without an organization is the platform's SuperAdmin.
// roleType says whether the role is for internal staff or external
// (vendor-side) users; the user screens offer only the roles of the user's type.
// guid is the role's public identifier (unique) — the API addresses roles by it.
@Entity('roles')
@Index('IDX_role_org_code', ['organizationId', 'code'], { unique: true })
@Index('UQ_role_guid', ['guid'], { unique: true })
export class RoleEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({nullable: false,  length: 100})
  guid: string;

  @Column({nullable: false, length: 100})
  name: string;

  @Column({nullable: false, default: 1})
  is_active: number;

  @OneToMany(() => User, (user) => user.role)
  users: User[];

  // ── Role Master ────────────────────────────────────────────────────

  /** NULL for a system role; the owning organization for a role created in the Role Master. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  organizationId: string | null;

  /** Server-generated per-organization code (NULL for system roles). */
  @Column({ type: 'varchar', length: 20, nullable: true })
  code: string | null;

  @Column({ type: 'enum', enum: RoleType, default: RoleType.INTERNAL })
  roleType: RoleType;

  /** A built-in role (see BUILT_IN_ROLES): name, type and status are fixed; it cannot be deleted. */
  @Column({ default: false, name: 'is_system' })
  isSystem: boolean;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  trackingId: string | null;

  @Column({ default: false, name: 'is_deleted' })
  isDeleted: boolean;

  @Column({ type: 'datetime', nullable: true })
  deletedAt: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  deletedBy: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  updatedBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
