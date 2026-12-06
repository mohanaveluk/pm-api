import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import { BidOpeningSessionStatus } from '../enums/bid-opening.enums';
import { BidOpeningSessionParticipant } from './bid-opening-session-participant.entity';

// The opening of one sealed-bid RFQ revision. Authorized participants sign in
// to the session one by one (each with their own password); the bids are
// opened only when the project's quorum is met, in a transaction that locks
// the session row (no duplicate opening). Until a session of the revision is
// OPENED, the buyer's screens do not show the vendors' prices.
// The full Bid Opening Document workflow builds on this foundation.
@Entity('bid_opening_sessions')
@Index('IDX_bos_rfq', ['rfqId', 'status'])
export class BidOpeningSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  /** The RFQ revision (rfqs.id). */
  @Column({ length: 36 })
  rfqId: string;

  @Column({ length: 36 })
  projectId: string;

  @Column({ length: 36 })
  authorizationId: string;

  @Column({ type: 'enum', enum: BidOpeningSessionStatus, default: BidOpeningSessionStatus.IN_PROGRESS })
  status: BidOpeningSessionStatus;

  /**
   * The vendor submissions (rfq_vendors ids) this opening releases, chosen by
   * the authorizer who started it; the others stay sealed for good on this
   * revision (their prices come back only through a new revision). Null on
   * sessions from before the choice existed: every submission.
   */
  @Column({ type: 'json', nullable: true })
  selectedVendorIds: string[] | null;

  /** The quorum at the start (minimum, or every assigned user). */
  @Column({ type: 'int' })
  requiredParticipants: number;

  @OneToMany(() => BidOpeningSessionParticipant, (p) => p.session)
  participants: BidOpeningSessionParticipant[];

  @Column({ type: 'varchar', length: 255 })
  startedBy: string;

  @Column({ type: 'datetime' })
  startedAt: Date;

  @Column({ type: 'varchar', length: 255, nullable: true })
  openedBy: string | null;

  @Column({ type: 'datetime', nullable: true })
  openedAt: Date | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  trackingId: string | null;

  @VersionColumn()
  version: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
