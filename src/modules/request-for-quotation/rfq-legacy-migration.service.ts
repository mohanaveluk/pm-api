import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { Rfq } from './entities/rfq.entity';
import { RfqMaster } from './entities/rfq-master.entity';
import { RfqVendor } from './entities/rfq-vendor.entity';
import { RfqDocument } from './entities/rfq-document.entity';
import { RfqVendorItemQuote } from './entities/rfq-vendor-item-quote.entity';
import { RfqVendorOtherCharge } from './entities/rfq-vendor-other-charge.entity';
import { RfqVendorChecklistItem } from './entities/rfq-vendor-checklist-item.entity';
import { RfqVendorComplianceAnswer } from './entities/rfq-vendor-compliance-answer.entity';
import { RfqVendorDeviation } from './entities/rfq-vendor-deviation.entity';
import {
  RfqBidStatus, RfqDeviationCategory, RfqDocumentSection, RfqEmailStatus, RfqStatus, RfqVendorStatus,
} from './enums/rfq.enums';

/**
 * Brings RFQs saved before revisions and multiple vendors into the new shape —
 * once, at start-up, and safe to run again (it only touches what is missing):
 *
 *  1. every rfqs row without a master gets one (grouped by RFQ number; the
 *     highest revision becomes the latest);
 *  2. every RFQ with a single vendor (rfqs.vendorId) but no rfq_vendors row
 *     gets one, with that vendor's acknowledgement, prices, other charges,
 *     checklist, compliance answers, deviations and documents copied over —
 *     the RFQ-level ACKNOWLEDGED / DECLINED / QUOTED statuses move to the
 *     vendor row (the revision becomes ISSUED).
 *
 * The old columns and tables are left in place (read-only) for safety.
 */
@Injectable()
export class RfqLegacyMigrationService implements OnApplicationBootstrap {
  constructor(private readonly dataSource: DataSource, private readonly logger: CustomLoggerService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const masters = await this.createMasters();
      const vendors = await this.createVendorRows();
      if (masters || vendors) {
        this.logger.log(`RFQ migration: ${masters} RFQ master(s) and ${vendors} vendor response(s) created`, RfqLegacyMigrationService.name);
      }
    } catch (err) {
      // Never stop the API: the next start tries again.
      this.logger.error(
        `RFQ migration failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  /** Step 1: a master for every RFQ number that has none. */
  async createMasters(): Promise<number> {
    const orphans = await this.dataSource.getRepository(Rfq).find({
      where: { masterId: IsNull() },
      select: { id: true, organizationId: true, code: true, rfqNumber: true, revisionNo: true, isDeleted: true, createdBy: true },
    });
    if (!orphans.length) return 0;
    const groups = new Map<string, Rfq[]>();
    for (const r of orphans) {
      const key = `${r.organizationId}|${r.rfqNumber.toLowerCase()}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    let created = 0;
    for (const revisions of groups.values()) {
      await this.dataSource.transaction(async (manager) => {
        revisions.sort((a, b) => a.revisionNo - b.revisionNo);
        const first = revisions[0];
        const live = revisions.filter((r) => !r.isDeleted);
        const latest = live[live.length - 1] ?? revisions[revisions.length - 1];
        let master = await manager.findOne(RfqMaster, { where: { organizationId: first.organizationId, rfqNumber: first.rfqNumber } });
        if (!master) {
          master = await manager.save(RfqMaster, manager.create(RfqMaster, {
            organizationId: first.organizationId, code: await this.freeCode(manager, first.organizationId, first.code),
            rfqNumber: first.rfqNumber, latestRevisionId: latest.id, latestRevisionNo: latest.revisionNo,
            isDeleted: !live.length, createdBy: first.createdBy,
          }));
          created++;
        }
        for (const r of revisions) {
          await manager.update(Rfq, { id: r.id }, { masterId: master.id, isLatestRevision: r.id === latest.id && !r.isDeleted });
        }
        await manager.update(RfqMaster, { id: master.id }, { latestRevisionId: latest.id, latestRevisionNo: latest.revisionNo });
      });
    }
    return created;
  }

  /** Step 2: the single vendor of an older RFQ becomes its rfq_vendors row, with its response. */
  async createVendorRows(): Promise<number> {
    const pending: Array<{ id: string }> = await this.dataSource.query(
      `SELECT r.id FROM rfqs r
       WHERE r.vendorId IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM rfq_vendors rv WHERE rv.rfqId = r.id)`,
    );
    let created = 0;
    for (const { id } of pending) {
      await this.dataSource.transaction(async (manager) => {
        const rfq = await manager.findOne(Rfq, {
          where: { id },
          relations: {
            vendor: true, items: true, otherCharges: true, checklist: true, compliances: true, deviations: true,
            acknowledgement: true, documents: true,
          },
          relationLoadStrategy: 'query',
        });
        if (!rfq?.vendorId) return;
        const vendorStatus = this.vendorStatusOf(rfq);
        const ack = rfq.acknowledgement;
        const rv = await manager.save(RfqVendor, manager.create(RfqVendor, {
          organizationId: rfq.organizationId,
          rfqId: rfq.id,
          vendorId: rfq.vendorId,
          sequence: 1,
          status: vendorStatus,
          issuedAt: rfq.issuedAt ?? null,
          emailStatus: rfq.issuedAt ? RfqEmailStatus.SENT : RfqEmailStatus.NOT_SENT,
          emailTo: rfq.vendor?.email ?? null,
          emailAttempts: rfq.issuedAt ? 1 : 0,
          emailSentAt: rfq.issuedAt ?? null,
          participate: ack?.participate ?? null,
          willSubmitQuotation: ack?.willSubmitQuotation ?? null,
          ackVendorName: ack?.vendorName ?? null,
          ackContactPerson: ack?.contactPerson ?? null,
          ackEmail: ack?.email ?? null,
          ackPhone: ack?.phone ?? null,
          acknowledgedBy: ack?.acknowledgedBy ?? null,
          acknowledgedAt: ack?.acknowledgedAt ?? null,
          quotedCurrency: rfq.quotedCurrency ?? null,
          respondedAt: rfq.quotedAt ?? null,
          respondedBy: rfq.quotedBy ?? null,
          submissionCount: rfq.quotedAt ? 1 : 0,
        }));
        const org = rfq.organizationId;
        for (const i of rfq.items ?? []) {
          const answered = i.unitPrice != null || i.deliveryDuration || i.remarks;
          if (!answered) continue;
          await manager.save(RfqVendorItemQuote, manager.create(RfqVendorItemQuote, {
            organizationId: org, rfqVendorId: rv.id, rfqItemId: i.id,
            bidStatus: i.unitPrice != null ? RfqBidStatus.BID : null,
            unitPrice: i.unitPrice, totalPrice: i.totalPrice, exchangeRate: i.exchangeRate, totalPriceUsd: i.totalPriceUsd,
            deliveryDuration: i.deliveryDuration, remarks: i.remarks,
          }));
        }
        for (const c of rfq.otherCharges ?? []) {
          await manager.save(RfqVendorOtherCharge, manager.create(RfqVendorOtherCharge, {
            organizationId: org, rfqVendorId: rv.id, sequence: c.sequence, title: c.title, amount: c.amount,
          }));
        }
        if (rfq.status !== RfqStatus.DRAFT) {
          for (const c of rfq.checklist ?? []) {
            await manager.save(RfqVendorChecklistItem, manager.create(RfqVendorChecklistItem, {
              organizationId: org, rfqVendorId: rv.id, section: c.section, key: c.key, label: c.label, sequence: c.sequence,
              provided: c.provided, reason: c.reason,
            }));
          }
          for (const d of rfq.deviations ?? []) {
            await manager.save(RfqVendorDeviation, manager.create(RfqVendorDeviation, {
              organizationId: org, rfqVendorId: rv.id, category: RfqDeviationCategory.TECHNICAL, sequence: d.sequence,
              sourceDeviationId: d.sourceDeviationId, clauseNo: d.clauseNo, rfqRequirement: d.rfqRequirement,
              vendorDeviation: d.vendorDeviation, justification: d.justification,
            }));
          }
        }
        for (const c of rfq.compliances ?? []) {
          if (c.vendorResponse == null && c.compliant == null && c.remarks == null) continue;
          await manager.save(RfqVendorComplianceAnswer, manager.create(RfqVendorComplianceAnswer, {
            organizationId: org, rfqVendorId: rv.id, rfqComplianceId: c.id,
            vendorResponse: c.vendorResponse, compliant: c.compliant, remarks: c.remarks,
          }));
        }
        const vendorSections = [RfqDocumentSection.VENDOR_QUALIFICATION, RfqDocumentSection.ACKNOWLEDGEMENT];
        for (const d of (rfq.documents ?? []).filter((x) => vendorSections.includes(x.section) && !x.rfqVendorId)) {
          await manager.update(RfqDocument, { id: d.id }, { rfqVendorId: rv.id });
        }
        if ([RfqStatus.ACKNOWLEDGED, RfqStatus.DECLINED, RfqStatus.QUOTED].includes(rfq.status)) {
          await manager.update(Rfq, { id: rfq.id }, { status: RfqStatus.ISSUED });
        }
        created++;
      });
    }
    return created;
  }

  private vendorStatusOf(rfq: Rfq): RfqVendorStatus {
    switch (rfq.status) {
      case RfqStatus.DRAFT: return RfqVendorStatus.INVITED;
      case RfqStatus.ACKNOWLEDGED: return RfqVendorStatus.ACKNOWLEDGED;
      case RfqStatus.DECLINED: return RfqVendorStatus.DECLINED;
      case RfqStatus.QUOTED: return RfqVendorStatus.RESPONDED;
      default:
        if (rfq.quotedAt) return RfqVendorStatus.RESPONDED;
        if (rfq.acknowledgement) return rfq.acknowledgement.willSubmitQuotation ? RfqVendorStatus.ACKNOWLEDGED : RfqVendorStatus.DECLINED;
        return RfqVendorStatus.ISSUED;
    }
  }

  /** Two older RFQs could share a code only by hand-made data; keep master codes unique. */
  private async freeCode(manager: EntityManager, organizationId: string, code: string): Promise<string> {
    let candidate = code;
    for (let n = 2; await manager.count(RfqMaster, { where: { organizationId, code: candidate } }); n++) {
      candidate = `${code}-${n}`.slice(0, 20);
    }
    return candidate;
  }
}
