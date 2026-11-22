import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { RfqVendor } from './rfq-vendor.entity';
import { RfqDeviationCategory } from '../enums/rfq.enums';

// One deviation in a vendor's response — technical and commercial deviations
// are kept apart. Clause No. and RFQ Requirement are required; Justification
// too when Vendor Deviation is not ticked.
@Entity('rfq_vendor_deviations')
@Index('IDX_rfqvd_vendor', ['rfqVendorId', 'category', 'sequence'])
export class RfqVendorDeviation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column()
  rfqVendorId: string;

  @ManyToOne(() => RfqVendor, (v) => v.deviations, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqVendorId' })
  rfqVendor: RfqVendor;

  @Column({ type: 'enum', enum: RfqDeviationCategory, default: RfqDeviationCategory.TECHNICAL })
  category: RfqDeviationCategory;

  @Column({ type: 'int' })
  sequence: number;

  /** The material requisition deviation it was brought in from, if any. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  sourceDeviationId: string | null;

  @Column({ length: 50 })
  clauseNo: string;

  @Column({ type: 'text' })
  rfqRequirement: string;

  @Column({ default: false })
  vendorDeviation: boolean;

  @Column({ type: 'text', nullable: true })
  justification: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
