import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { RfqVendor } from './rfq-vendor.entity';
import { RfqItem } from './rfq-item.entity';
import { RfqBidStatus } from '../enums/rfq.enums';

const decimal = { to: (v: number | null) => v, from: (v: string | null) => (v === null ? null : Number(v)) };

// One vendor's quote for one price-schedule line. NOT_TO_BID lines need no
// price and are left out of the vendor's totals (partial bidding).
@Entity('rfq_vendor_item_quotes')
@Index('UQ_rfqvq_vendor_item', ['rfqVendorId', 'rfqItemId'], { unique: true })
@Index('IDX_rfqvq_item', ['rfqItemId'])
export class RfqVendorItemQuote {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  @Column()
  rfqVendorId: string;

  @ManyToOne(() => RfqVendor, (v) => v.quotes, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqVendorId' })
  rfqVendor: RfqVendor;

  @Column()
  rfqItemId: string;

  @ManyToOne(() => RfqItem, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rfqItemId' })
  rfqItem: RfqItem;

  /** null until the vendor decides. */
  @Column({ type: 'enum', enum: RfqBidStatus, nullable: true })
  bidStatus: RfqBidStatus | null;

  @Column({ type: 'decimal', precision: 18, scale: 4, nullable: true, transformer: decimal })
  unitPrice: number | null;

  @Column({ type: 'decimal', precision: 18, scale: 4, nullable: true, transformer: decimal })
  totalPrice: number | null;

  @Column({ type: 'decimal', precision: 18, scale: 6, nullable: true, transformer: decimal })
  exchangeRate: number | null;

  @Column({ type: 'decimal', precision: 18, scale: 4, nullable: true, transformer: decimal })
  totalPriceUsd: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  deliveryDuration: string | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
