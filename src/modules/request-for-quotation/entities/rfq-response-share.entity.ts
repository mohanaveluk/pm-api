import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

/** One recipient of a shared vendor response, and how its email went. */
export interface RfqShareRecipient {
  userId: string;
  name: string;
  email: string;
  status: 'SENT' | 'FAILED';
  error?: string | null;
}

// Audit of "Share Response": the RFQ buyer sent one vendor's response to
// material requisition users — who, when, to whom, and whether prices were
// included (excluded unless the buyer ticked "Include Price Information").
@Entity('rfq_response_shares')
@Index('IDX_rfqs_rfq', ['rfqId', 'sharedAt'])
@Index('IDX_rfqs_vendor', ['rfqVendorId'])
export class RfqResponseShare {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column()
  rfqId: string;

  @Column()
  rfqVendorId: string;

  @Column({ default: false })
  includePrices: boolean;

  @Column({ type: 'text', nullable: true })
  message: string | null;

  @Column({ type: 'json' })
  recipients: RfqShareRecipient[];

  @Column({ length: 150 })
  sharedBy: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  sharedByName: string | null;

  @CreateDateColumn()
  sharedAt: Date;
}
