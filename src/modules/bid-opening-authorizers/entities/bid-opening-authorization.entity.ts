import {
  Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn,
} from 'typeorm';
import { Organization } from '../../organization/entity/organization.entity';
import { Project } from '../../project/entities/project.entity';
import { AuthorizationStatus } from '../enums/bid-opening.enums';
import { BidOpeningAuthorizedUser } from './bid-opening-authorized-user.entity';

// A project's sealed-bid opening configuration: who is authorized (the users)
// and how many of them must take part in an opening. One live configuration
// per project (soft-deleted ones stay for history; every change is a workflow step).
@Entity('bid_opening_authorizations')
@Index('IDX_boa_org_project', ['organizationId', 'projectId'])
@Index('IDX_boa_org_status', ['organizationId', 'status'])
export class BidOpeningAuthorization {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organizationId' })
  organization: Organization;

  @Column({ length: 36 })
  projectId: string;

  @ManyToOne(() => Project, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  /** Distinct authorized participants an opening needs (default 3). */
  @Column({ type: 'int', default: 3 })
  minimumRequiredParticipants: number;

  @Column({ default: true })
  requireMinimumParticipants: boolean;

  /** Every active authorized user must take part (overrides the minimum when larger). */
  @Column({ default: false })
  requireAllAssignedUsers: boolean;

  @Column({ type: 'date' })
  validFrom: string;

  @Column({ type: 'date', nullable: true })
  validUntil: string | null;

  @Column({ type: 'enum', enum: AuthorizationStatus, default: AuthorizationStatus.ACTIVE })
  status: AuthorizationStatus;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @OneToMany(() => BidOpeningAuthorizedUser, (u) => u.authorization)
  users: BidOpeningAuthorizedUser[];

  @Column({ type: 'varchar', length: 30, nullable: true })
  trackingId: string | null;

  @Column({ default: false, name: 'is_deleted' })
  isDeleted: boolean;

  @Column({ type: 'datetime', nullable: true })
  deletedAt: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  deletedBy: string | null;

  /** The administrator (email). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  updatedBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
