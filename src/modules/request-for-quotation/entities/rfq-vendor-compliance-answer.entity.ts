import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { RfqVendor } from './rfq-vendor.entity';
import { RfqCompliance } from './rfq-compliance.entity';

// One vendor's answer to one compliance requirement of the revision.
@Entity('rfq_vendor_compliance_answers')
@Index('UQ_rfqva_vendor_compliance', ['rfqVendorId', 'rfqComplianceId'], { unique: true })
@Index('IDX_rfqva_compliance', ['rfqComplianceId'])
export class RfqVendorComplianceAnswer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column()
  rfqVendorId: string;

  @ManyToOne(() => RfqVendor, (v) => v.complianceAnswers, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqVendorId' })
  rfqVendor: RfqVendor;

  @Column()
  rfqComplianceId: string;

  @ManyToOne(() => RfqCompliance, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqComplianceId' })
  rfqCompliance: RfqCompliance;

  @Column({ type: 'text', nullable: true })
  vendorResponse: string | null;

  /** null until the vendor answers; No needs remarks. */
  @Column({ type: 'boolean', nullable: true })
  compliant: boolean | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
