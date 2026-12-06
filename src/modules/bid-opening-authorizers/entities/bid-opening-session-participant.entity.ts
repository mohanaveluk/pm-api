import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { BidOpeningSession } from './bid-opening-session.entity';

// A participant who signed in to an opening session with their own password —
// who, when, from where. One row per person per session.
@Entity('bid_opening_session_participants')
@Index('UQ_bosp_session_user', ['sessionId', 'userId'], { unique: true })
export class BidOpeningSessionParticipant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 36 })
  sessionId: string;

  @ManyToOne(() => BidOpeningSession, (s) => s.participants, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sessionId' })
  session: BidOpeningSession;

  @Column({ length: 36 })
  userId: string;

  /** The authorization row that allowed it (bid_opening_authorized_users.id). */
  @Column({ length: 36 })
  authorizedUserId: string;

  @Column({ type: 'varchar', length: 255 })
  email: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 10 })
  userType: string;

  @Column({ type: 'datetime' })
  authenticatedAt: Date;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ipAddress: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  userAgent: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
