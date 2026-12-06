import { Column, CreateDateColumn, Entity, Index, JoinColumn, OneToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../../user/entity/user.entity';

// The security side of an external authorized (bid opener) account. The
// identity itself is a `user` row (is_internal = 0, BidOpener role) so it signs
// in through the normal login; this row holds what the user table has not:
// the person's company, the single-use activation / reset tokens (SHA-256
// hashes only — the raw token exists only in the email) and sign-in lockout.
// Never returned by any API.
@Entity('authorized_user_accounts')
@Index('UQ_aua_user', ['userId'], { unique: true })
@Index('IDX_aua_activation', ['activationTokenHash'])
@Index('IDX_aua_reset', ['resetTokenHash'])
export class AuthorizedUserAccount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 36 })
  userId: string;

  @OneToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column()
  organizationId: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  companyName: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  designation: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  country: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  activationTokenHash: string | null;

  @Column({ type: 'datetime', nullable: true })
  activationTokenExpiry: Date | null;

  @Column({ type: 'datetime', nullable: true })
  activationSentAt: Date | null;

  @Column({ type: 'datetime', nullable: true })
  activatedAt: Date | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  resetTokenHash: string | null;

  @Column({ type: 'datetime', nullable: true })
  resetTokenExpiry: Date | null;

  /** Reset emails sent in the current hour window (rate limit). */
  @Column({ type: 'int', default: 0 })
  resetRequestCount: number;

  @Column({ type: 'datetime', nullable: true })
  resetWindowStartedAt: Date | null;

  @Column({ type: 'datetime', nullable: true })
  passwordChangedAt: Date | null;

  @Column({ type: 'int', default: 0 })
  failedAttempts: number;

  @Column({ type: 'datetime', nullable: true })
  lockedUntil: Date | null;

  @Column({ type: 'datetime', nullable: true })
  lastLoginAt: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
