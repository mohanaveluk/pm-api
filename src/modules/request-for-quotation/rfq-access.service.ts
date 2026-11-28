import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Vendor } from '../vendor/entities/vendor.entity';
import { Rfq } from './entities/rfq.entity';
import { RfqVendor } from './entities/rfq-vendor.entity';
import { RFQ_BUYER_ROLES, RFQ_READER_ROLES, RFQ_VENDOR_ROLE, RfqStatus, RfqVendorStatus } from './enums/rfq.enums';

/** Who is acting (from the JWT). */
export interface RfqActor {
  userId: string;
  email: string;
  name: string;
  role: string;
  isInternal: boolean;
}

export type RfqViewer = 'BUYER' | 'VENDOR' | 'READER';

/**
 * Who may see and do what on an RFQ.
 *
 *  - Buyers (RFQ_BUYER_ROLES, internal) write RFQs; readers (RFQ_READER_ROLES) see them.
 *  - A vendor account (external, or a vendor role) is linked to the vendor
 *    records whose email — or whose creator — is the account's email. It sees
 *    only the revisions it was invited to, once issued, and only its own
 *    response; never another vendor's.
 */
@Injectable()
export class RfqAccessService {
  constructor(@InjectRepository(Vendor) private readonly vendorRepo: Repository<Vendor>) {}

  isBuyer(actor: RfqActor): boolean {
    return actor.isInternal && RFQ_BUYER_ROLES.includes(actor.role);
  }

  isReader(actor: RfqActor): boolean {
    return actor.isInternal && RFQ_READER_ROLES.includes(actor.role);
  }

  /** A vendor-side account: external, or holding a vendor role. */
  isVendorAccount(actor: RfqActor): boolean {
    return !actor.isInternal || RFQ_VENDOR_ROLE.includes(actor.role);
  }

  /** The vendor records the account answers for (matched on email or creator). */
  async vendorIdsOf(organizationId: string, actor: RfqActor): Promise<string[]> {
    if (!this.isVendorAccount(actor)) return [];
    const rows = await this.vendorRepo.createQueryBuilder('v')
      .select('v.id', 'id')
      .where('v.organizationId = :organizationId', { organizationId })
      .andWhere('v.isDeleted = :no', { no: false })
      .andWhere('(LOWER(v.email) = :me OR LOWER(v.createdBy) = :me)', { me: actor.email.toLowerCase() })
      .getRawMany<{ id: string }>();
    return rows.map((r) => r.id);
  }

  /** The account's own invitation on this revision (rfq.vendors must be loaded). */
  ownInvitation(rfq: Rfq, vendorIds: string[]): RfqVendor | null {
    if (!vendorIds.length) return null;
    return (rfq.vendors ?? []).find((v) => vendorIds.includes(v.vendorId)) ?? null;
  }

  /**
   * The viewer of a revision, or an error when the actor may not open it.
   * A vendor never sees a draft (nor an invitation not issued yet).
   */
  viewerOf(rfq: Rfq, actor: RfqActor, own: RfqVendor | null): RfqViewer {
    if (own && this.isVendorAccount(actor)) {
      if (rfq.status === RfqStatus.DRAFT || own.status === RfqVendorStatus.INVITED) {
        throw new NotFoundException('RFQ not found');
      }
      return 'VENDOR';
    }
    if (this.isBuyer(actor)) return 'BUYER';
    if (this.isReader(actor) || (actor.isInternal && rfq.createdBy === actor.email)) return 'READER';
    throw new ForbiddenException('You do not have access to this RFQ');
  }

  assertBuyer(actor: RfqActor): void {
    if (!this.isBuyer(actor)) throw new ForbiddenException('Only a company buyer can do this');
  }
}
