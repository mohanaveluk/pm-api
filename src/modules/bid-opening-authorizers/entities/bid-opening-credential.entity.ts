import { Column, CreateDateColumn, Entity, Index, JoinColumn, OneToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../../user/entity/user.entity';

// The Bid Opening Authorization Password of one user — separate from the
// sign-in password, used only to authorize a sealed-bid opening. Holds only
// hashes: the password (bcrypt), the current one-time code and the short-lived
// reset ticket (keyed SHA-256). Set and reset through an OTP sent to the
// signed-in user's own email; locked after repeated wrong passwords.
@Entity('bid_opening_credentials')
@Index('UQ_boc_user', ['userId'], { unique: true })
export class BidOpeningCredential {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 36 })
  userId: string;

  @OneToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId', foreignKeyConstraintName: 'FK_boc_user' })
  user: User;

  /** bcrypt hash; null until the user sets the password. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  passwordHash: string | null;

  @Column({ type: 'datetime', nullable: true })
  passwordSetAt: Date | null;

  @Column({ type: 'int', default: 0 })
  failedAttempts: number;

  @Column({ type: 'datetime', nullable: true })
  lockedUntil: Date | null;

  @Column({ type: 'datetime', nullable: true })
  lastAuthorizedAt: Date | null;

  // ── One-time code (set / forgot password) ──

  @Column({ type: 'varchar', length: 64, nullable: true })
  otpHash: string | null;

  @Column({ type: 'datetime', nullable: true })
  otpExpiresAt: Date | null;

  /** Wrong codes entered against the current OTP. */
  @Column({ type: 'int', default: 0 })
  otpAttempts: number;

  @Column({ type: 'datetime', nullable: true })
  otpSentAt: Date | null;

  /** Codes sent in the current hour window (resend limit). */
  @Column({ type: 'int', default: 0 })
  otpRequestCount: number;

  @Column({ type: 'datetime', nullable: true })
  otpWindowStartedAt: Date | null;

  // ── Reset ticket (proves the OTP was verified; single use) ──

  @Column({ type: 'varchar', length: 64, nullable: true })
  resetTicketHash: string | null;

  @Column({ type: 'datetime', nullable: true })
  resetTicketExpiresAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
