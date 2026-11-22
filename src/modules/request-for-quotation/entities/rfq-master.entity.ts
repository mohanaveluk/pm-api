import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index, OneToMany } from 'typeorm';
import { Rfq } from './rfq.entity';

// One Request for Quotation across all its revisions: the RFQ number never
// changes; each revision (Rev 0, 1, 2, …) is an rfqs row pointing here.
// The row is locked (SELECT … FOR UPDATE) while a revision is created, so two
// users cannot create the same revision number at once.
@Entity('rfq_masters')
@Index('UQ_rfqm_org_number', ['organizationId', 'rfqNumber'], { unique: true })
@Index('UQ_rfqm_org_code', ['organizationId', 'code'], { unique: true })
export class RfqMaster {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  organizationId: string;

  /** System sequence (0001, 0002, …). */
  @Column({ length: 20 })
  code: string;

  /** The number people use (typed on the first revision, or the code). */
  @Column({ length: 50 })
  rfqNumber: string;

  /** The newest revision (draft or issued). */
  @Column({ type: 'varchar', length: 36, nullable: true })
  latestRevisionId: string | null;

  @Column({ type: 'int', default: 0 })
  latestRevisionNo: number;

  @OneToMany(() => Rfq, (r) => r.master)
  revisions: Rfq[];

  @Column({ default: false, name: 'is_deleted' })
  isDeleted: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
