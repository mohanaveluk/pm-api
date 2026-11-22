import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { RfqVendor } from './rfq-vendor.entity';
import { RfqChecklistSection } from '../enums/rfq.enums';

// One checklist line of one vendor's response ("Technical offer must include
// … / Commercial offer must include …"), seeded when the revision is issued.
@Entity('rfq_vendor_checklist_items')
@Index('UQ_rfqvk_vendor_key', ['rfqVendorId', 'key'], { unique: true })
export class RfqVendorChecklistItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column()
  rfqVendorId: string;

  @ManyToOne(() => RfqVendor, (v) => v.checklist, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqVendorId' })
  rfqVendor: RfqVendor;

  @Column({ type: 'enum', enum: RfqChecklistSection })
  section: RfqChecklistSection;

  @Column({ length: 50 })
  key: string;

  @Column({ length: 200 })
  label: string;

  @Column({ type: 'int' })
  sequence: number;

  /** null until the vendor answers. */
  @Column({ type: 'boolean', nullable: true })
  provided: boolean | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
