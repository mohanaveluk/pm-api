import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { RfqAccessEvent } from './rfq-access-audit.enums';

// Append-only record of who opened, viewed, downloaded or was refused an RFQ
// (and its sealed prices), and of every bid-opening authorization step. Rows
// are only ever inserted — the service has no update or delete. No passwords,
// OTPs, tokens or price values are ever written here.
@Entity('rfq_access_audit_logs')
@Index('IDX_raal_rfq', ['organizationId', 'rfqId', 'accessedAt'])
@Index('IDX_raal_user', ['organizationId', 'userId', 'accessedAt'])
export class RfqAccessAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 36 })
  organizationId: string;

  @Column({ type: 'varchar', length: 36, nullable: true })
  rfqId: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  projectId: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  vendorId: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  /** INTERNAL / EXTERNAL / VENDOR. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  userType: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  userEmail: string | null;

  @Column({ type: 'enum', enum: RfqAccessEvent })
  eventType: RfqAccessEvent;

  /** RFQ, RFQ_PDF, RFQ_DOCUMENT, VENDOR_RESPONSE, BID_OPENING, BID_OPENING_PASSWORD … */
  @Column({ type: 'varchar', length: 40, nullable: true })
  resourceType: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  resourceId: string | null;

  @Column({ type: 'boolean', nullable: true })
  sealedBid: boolean | null;

  /** SEALED / IN_PROGRESS / OPENED at the time of the event. */
  @Column({ type: 'varchar', length: 20, nullable: true })
  bidOpeningStatus: string | null;

  @Column({ type: 'boolean', nullable: true })
  pricesVisible: boolean | null;

  @Column({ type: 'boolean', default: true })
  accessGranted: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  denialReason: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ipAddress: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  userAgent: string | null;

  /** Counts and identifiers only — never secrets or prices. */
  @Column({ type: 'json', nullable: true })
  metadata: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'datetime' })
  accessedAt: Date;
}
