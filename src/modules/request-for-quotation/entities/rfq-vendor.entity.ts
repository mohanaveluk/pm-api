import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn, OneToMany,
} from 'typeorm';
import { Rfq } from './rfq.entity';
import { Vendor } from '../../vendor/entities/vendor.entity';
import { RfqEmailStatus, RfqVendorStatus, VendorCommercialTerms, RfqAdditionalTerm } from '../enums/rfq.enums';
import { RfqVendorItemQuote } from './rfq-vendor-item-quote.entity';
import { RfqVendorOtherCharge } from './rfq-vendor-other-charge.entity';
import { RfqVendorChecklistItem } from './rfq-vendor-checklist-item.entity';
import { RfqVendorComplianceAnswer } from './rfq-vendor-compliance-answer.entity';
import { RfqVendorDeviation } from './rfq-vendor-deviation.entity';

// One vendor invited to one RFQ revision, and that vendor's own progress:
// the RFQ email (sent separately to each vendor — delivery tracked here), the
// RFQ Acknowledgement Form, and the response summary. The response details
// are in the rfq_vendor_* tables and in rfq_documents (rfqVendorId).
@Entity('rfq_vendors')
@Index('UQ_rfqv_rfq_vendor', ['rfqId', 'vendorId'], { unique: true })
@Index('IDX_rfqv_vendor_status', ['vendorId', 'status'])
@Index('IDX_rfqv_org_status', ['organizationId', 'status'])
export class RfqVendor {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column()
  rfqId: string;

  @ManyToOne(() => Rfq, (r) => r.vendors, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqId' })
  rfq: Rfq;

  @Column()
  vendorId: string;

  @ManyToOne(() => Vendor, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'vendorId' })
  vendor: Vendor;

  /** Order shown on the RFQ. */
  @Column({ type: 'int', default: 1 })
  sequence: number;

  @Column({ type: 'enum', enum: RfqVendorStatus, default: RfqVendorStatus.INVITED })
  status: RfqVendorStatus;

  @Column({ type: 'datetime', nullable: true })
  issuedAt: Date | null;

  // ── The RFQ email (one per vendor) ───────────────────────────────

  @Column({ type: 'enum', enum: RfqEmailStatus, default: RfqEmailStatus.NOT_SENT })
  emailStatus: RfqEmailStatus;

  @Column({ type: 'varchar', length: 255, nullable: true })
  emailTo: string | null;

  @Column({ type: 'int', default: 0 })
  emailAttempts: number;

  @Column({ type: 'datetime', nullable: true })
  emailSentAt: Date | null;

  @Column({ type: 'datetime', nullable: true })
  emailLastAttemptAt: Date | null;

  @Column({ type: 'text', nullable: true })
  emailError: string | null;

  // ── RFQ Acknowledgement Form ─────────────────────────────────────

  @Column({ type: 'boolean', nullable: true })
  participate: boolean | null;

  @Column({ type: 'boolean', nullable: true })
  willSubmitQuotation: boolean | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  ackVendorName: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  ackContactPerson: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  ackEmail: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  ackPhone: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  acknowledgedBy: string | null;

  @Column({ type: 'datetime', nullable: true })
  acknowledgedAt: Date | null;

  // ── Response ─────────────────────────────────────────────────────

  /** The vendor's own reference number for its quotation (typed by the vendor; not a price). */
  @Column({ type: 'varchar', length: 100, nullable: true })
  quotationReference: string | null;

  /** Currency of the vendor's unit and total prices (ISO 4217). */
  @Column({ type: 'varchar', length: 3, nullable: true })
  quotedCurrency: string | null;

  @Column({ type: 'datetime', nullable: true })
  respondedAt: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  respondedBy: string | null;

  /** Commercial Terms entered by the vendor (RFQ-COM-001): the commercial fields and its remarks. */
  @Column({ type: 'json', nullable: true })
  commercialTerms: VendorCommercialTerms | null;

  /** Additional Terms the vendor added to its Commercial Terms (at most RFQ_MAX_ADDITIONAL_TERMS), in order. */
  @Column({ type: 'json', nullable: true })
  additionalTerms: RfqAdditionalTerm[] | null;

  /** How many times the response was submitted (re-submissions update it). */
  @Column({ type: 'int', default: 0 })
  submissionCount: number;

  @OneToMany(() => RfqVendorItemQuote, (q) => q.rfqVendor) quotes: RfqVendorItemQuote[];
  @OneToMany(() => RfqVendorOtherCharge, (c) => c.rfqVendor) otherCharges: RfqVendorOtherCharge[];
  @OneToMany(() => RfqVendorChecklistItem, (c) => c.rfqVendor) checklist: RfqVendorChecklistItem[];
  @OneToMany(() => RfqVendorComplianceAnswer, (a) => a.rfqVendor) complianceAnswers: RfqVendorComplianceAnswer[];
  @OneToMany(() => RfqVendorDeviation, (d) => d.rfqVendor) deviations: RfqVendorDeviation[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
