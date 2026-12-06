import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { User } from '../../user/entity/user.entity';

export enum PasswordResetPurpose {
  /** The user asked for it on the Forgot password page. */
  SELF_SERVICE = 'SELF_SERVICE',
  /** An administrator reset a staff member's password and sent them a set-password link. */
  ADMIN = 'ADMIN',
}

/**
 * A single-use password reset link for a staff / external user account
 * (authorized bid openers keep theirs on authorized_user_accounts).
 * Only the SHA-256 hash of the emailed token is stored.
 */
@Entity('password_reset_links')
@Index('IDX_prl_user_created', ['userId', 'createdAt'])
export class PasswordResetLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Index('UQ_prl_token_hash', { unique: true })
  @Column({ type: 'varchar', length: 64 })
  tokenHash: string;

  @Column({ type: 'enum', enum: PasswordResetPurpose, default: PasswordResetPurpose.SELF_SERVICE })
  purpose: PasswordResetPurpose;

  @Column({ type: 'datetime' })
  expiresAt: Date;

  /** Set when the link is used, or when a newer link / a password change makes it obsolete. */
  @Column({ type: 'datetime', nullable: true })
  usedAt: Date | null;

  /** Administrator who sent it (ADMIN links). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  requestedBy: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  requestedIp: string | null;

  @CreateDateColumn({ type: 'datetime' })
  createdAt: Date;
}
