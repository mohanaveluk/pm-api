import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { RfqVendor } from './rfq-vendor.entity';

const decimal = { to: (v: number | null) => v, from: (v: string | null) => (v === null ? null : Number(v)) };

// One extra charge in a vendor's quotation (freight, testing, packing, …).
// An optional charge (isOptional) is quoted on its own: never added to the
// quotation total — the buyer may take it or leave it.
@Entity('rfq_vendor_other_charges')
@Index('IDX_rfqvc_vendor', ['rfqVendorId', 'sequence'])
export class RfqVendorOtherCharge {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column()
  rfqVendorId: string;

  @ManyToOne(() => RfqVendor, (v) => v.otherCharges, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqVendorId' })
  rfqVendor: RfqVendor;

  @Column({ type: 'int' })
  sequence: number;

  @Column({ length: 200 })
  title: string;

  /** Optional description of the charge (what it covers). */
  @Column({ type: 'varchar', length: 1000, nullable: true })
  description: string | null;

  @Column({ type: 'decimal', precision: 18, scale: 4, transformer: decimal })
  amount: number;

  /** Optional charge: listed separately, not counted in the quotation total. */
  @Column({ default: false })
  isOptional: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
