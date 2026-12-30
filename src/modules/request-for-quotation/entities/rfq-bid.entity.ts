import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { Rfq } from './rfq.entity';
import { RfqVendor } from './rfq-vendor.entity';
import { RfqBidRecordStatus, RfqBidType } from '../enums/rfq.enums';

// A vendor's bid record on one RFQ revision (Bids). The vendor's submitted
// content stays in rfq_vendors and its child tables — this row classifies it
// (Technical / Commercial / Budgetary, priced or not) and tracks the buyer's
// side: the bid submission number and whether it was sent for evaluation.
// A Technical and Commercial RFQ gives two rows per vendor submission.
@Entity('rfq_bids')
@Index('UQ_rfqbid_vendor_type', ['rfqVendorId', 'bidType'], { unique: true })
@Index('IDX_rfqbid_org_rfq', ['organizationId', 'rfqId'])
@Index('UQ_rfqbid_number', ['organizationId', 'bidNumber'], { unique: true })
export class RfqBid {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  /** The RFQ revision the bid was submitted against. */
  @Column()
  rfqId: string;

  @ManyToOne(() => Rfq, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqId' })
  rfq: Rfq;

  /** The vendor's submission (its invitation row on that revision). */
  @Column()
  rfqVendorId: string;

  @ManyToOne(() => RfqVendor, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqVendorId' })
  rfqVendor: RfqVendor;

  @Column()
  vendorId: string;

  @Column({ type: 'enum', enum: RfqBidType })
  bidType: RfqBidType;

  /** Commercial and Budgetary bids carry prices; Technical bids do not. */
  @Column({ type: 'boolean', default: false })
  priced: boolean;

  /** Bid Submission Number: BID + the project's 2 digits + 7 digits; a Technical and Commercial pair shares it with -T / -C. */
  @Column({ type: 'varchar', length: 30 })
  bidNumber: string;

  @Column({ type: 'enum', enum: RfqBidRecordStatus, default: RfqBidRecordStatus.SUBMITTED })
  status: RfqBidRecordStatus;

  @Column({ type: 'datetime' })
  submittedAt: Date;

  /** How many times the vendor submitted (an update before the closing date counts again). */
  @Column({ type: 'int', default: 1 })
  submissionCount: number;

  @Column({ type: 'datetime', nullable: true })
  sentForEvaluationAt: Date | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  sentForEvaluationBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
