import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../../user/entity/user.entity';
import { AuthorizationRole, AuthorizedUserStatus, AuthorizedUserType, InvitationStatus } from '../enums/bid-opening.enums';
import { BidOpeningAuthorization } from './bid-opening-authorization.entity';

// One person authorized to open the sealed bids of a project. Internal and
// external people are both `user` rows (external ones: is_internal = 0 with the
// BidOpener role), so the assignment references exactly one identity through
// userId; userType says which kind it is. Revoking keeps the row (status
// INACTIVE, deactivatedBy/At) — the history stays.
@Entity('bid_opening_authorized_users')
@Index('UQ_boau_authorization_user', ['authorizationId', 'userId'], { unique: true })
@Index('IDX_boau_project_user', ['projectId', 'userId'])
@Index('IDX_boau_user', ['userId'])
export class BidOpeningAuthorizedUser {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column({ length: 36 })
  authorizationId: string;

  @ManyToOne(() => BidOpeningAuthorization, (a) => a.users, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'authorizationId' })
  authorization: BidOpeningAuthorization;

  @Column({ length: 36 })
  projectId: string;

  @Column({ type: 'enum', enum: AuthorizedUserType })
  userType: AuthorizedUserType;

  @Column({ length: 36 })
  userId: string;

  @ManyToOne(() => User, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /** Snapshot for the history (the user's current email is read through the relation). */
  @Column({ length: 255 })
  email: string;

  @Column({ type: 'enum', enum: AuthorizationRole, default: AuthorizationRole.BID_OPENER })
  authorizationRole: AuthorizationRole;

  @Column({ type: 'enum', enum: [AuthorizedUserStatus.ACTIVE, AuthorizedUserStatus.INACTIVE], default: AuthorizedUserStatus.ACTIVE })
  status: AuthorizedUserStatus;

  @Column({ type: 'enum', enum: InvitationStatus, default: InvitationStatus.PENDING })
  invitationStatus: InvitationStatus;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  invitationError: string | null;

  @Column({ type: 'datetime', nullable: true })
  invitationSentAt: Date | null;

  @Column({ type: 'varchar', length: 255 })
  assignedBy: string;

  @Column({ type: 'datetime' })
  assignedAt: Date;

  @Column({ type: 'datetime', nullable: true })
  activatedAt: Date | null;

  @Column({ type: 'date' })
  validFrom: string;

  @Column({ type: 'date', nullable: true })
  validUntil: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  deactivatedBy: string | null;

  @Column({ type: 'datetime', nullable: true })
  deactivatedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
