import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { MaterialRequisitionItem } from '../material-requisition/entities/material-requisition-item.entity';
import { Rfq } from './entities/rfq.entity';
import { RfqItem } from './entities/rfq-item.entity';
import { RFQ_RESERVING_STATUSES, RfqStatus } from './enums/rfq.enums';

/** How much of one material requisition line is spoken for. */
export interface LineAllocation {
  requisitionItemId: string;
  /** The line's requested quantity. */
  requested: number;
  /** Stock on hand for the material (no inventory module yet → 0). */
  stockOnHand: number;
  /** Reserved by issued RFQs (one active revision per RFQ, counted once whatever the number of vendors). */
  inProgress: number;
  /** Committed on purchase orders (no PO module yet → 0; a PO will take over its RFQ's reservation). */
  ordered: number;
  /** In draft RFQs — informational only, drafts reserve nothing. */
  draft: number;
  /** requested − stockOnHand − inProgress − ordered, never below 0. */
  balance: number;
}

/** The RFQ whose own reservation does not count against it (being edited / revised / issued). */
export interface AllocationExclusion {
  rfqId?: string | null;
  masterId?: string | null;
}

/** One line an RFQ wants to reserve. */
export interface AllocationRequest {
  requisitionItemId: string;
  quantity: number;
  /** "MR-0002 line 3 (PIPE-001)" for messages. */
  label: string;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Quantity allocation of material requisition lines to RFQs.
 *
 *   Balance = Requested − Stock on Hand − In Progress (issued RFQs) − Ordered (POs)
 *
 * - A DRAFT RFQ reserves nothing (shown as "draft" for information).
 * - ISSUING a revision reserves its quantities. Issuing a new revision
 *   supersedes the older one, so the RFQ's reservation is MODIFIED (never
 *   doubled): reducing 10 → 6 releases the 4 only when the new revision is issued.
 * - CANCELLED / SUPERSEDED / deleted revisions release their reservation.
 * - The quantity is per RFQ line, never per vendor (10 sent to 5 vendors is 10).
 * - Issue runs `reserve()` inside its transaction: the requisition lines are
 *   locked (SELECT … FOR UPDATE) and the balance re-checked, so two buyers
 *   issuing at the same moment cannot over-allocate a line.
 */
@Injectable()
export class RequisitionAllocationService {
  constructor(private readonly dataSource: DataSource) {}

  /** Allocation of each requisition line (lines not found are left out). */
  async forLines(
    organizationId: string, requisitionItemIds: string[], except: AllocationExclusion | null = null, manager?: EntityManager,
  ): Promise<Map<string, LineAllocation>> {
    const ids = [...new Set(requisitionItemIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const em = manager ?? this.dataSource.manager;
    const lines = await em.find(MaterialRequisitionItem, {
      where: { id: In(ids), organizationId }, select: { id: true, requestedQty: true },
    });
    const reserved = await this.sumByLine(em, organizationId, ids, RFQ_RESERVING_STATUSES, except, false);
    const drafts = await this.sumByLine(em, organizationId, ids, [RfqStatus.DRAFT], except, true);
    return new Map(lines.map((l) => [l.id, this.allocation(l.id, Number(l.requestedQty), reserved.get(l.id) ?? 0, drafts.get(l.id) ?? 0)]));
  }

  /** Allocation of every line of the given requisitions, keyed by line id. */
  async forRequisitions(
    organizationId: string, requisitionIds: string[], except: AllocationExclusion | null = null,
  ): Promise<Map<string, LineAllocation>> {
    if (!requisitionIds.length) return new Map();
    const lines = await this.dataSource.manager.find(MaterialRequisitionItem, {
      where: { requisitionId: In([...new Set(requisitionIds)]), organizationId }, select: { id: true },
    });
    return this.forLines(organizationId, lines.map((l) => l.id), except);
  }

  /**
   * Reserves the lines for an RFQ being issued — call inside the issue
   * transaction. Locks the requisition lines (in id order, so concurrent
   * issues queue instead of deadlocking), re-reads what other RFQs hold and
   * refuses any line asking for more than its balance.
   */
  async reserve(
    manager: EntityManager, organizationId: string, requests: AllocationRequest[], except: AllocationExclusion,
  ): Promise<Map<string, LineAllocation>> {
    const ids = [...new Set(requests.map((r) => r.requisitionItemId))].sort();
    if (!ids.length) return new Map();
    await manager.find(MaterialRequisitionItem, {
      where: { id: In(ids), organizationId }, select: { id: true }, order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' },
    });
    const allocations = await this.forLines(organizationId, ids, except, manager);
    const wanted = new Map<string, number>();
    for (const r of requests) wanted.set(r.requisitionItemId, (wanted.get(r.requisitionItemId) ?? 0) + r.quantity);
    const problems: string[] = [];
    for (const r of requests) {
      const a = allocations.get(r.requisitionItemId);
      if (!a) { problems.push(`${r.label} no longer exists on its requisition`); continue; }
      const qty = wanted.get(r.requisitionItemId) ?? 0;
      if (qty > a.balance + 1e-9) {
        problems.push(`${r.label}: ${qty} requested but only ${a.balance} is still available`
          + (a.inProgress ? ` (${a.inProgress} already in progress on other issued RFQs)` : ''));
      }
      wanted.delete(r.requisitionItemId);
    }
    if (problems.length) {
      throw new ConflictException(`The RFQ quantities are no longer available — ${problems.join('; ')}. Reload the RFQ and adjust the quantities.`);
    }
    return allocations;
  }

  private allocation(requisitionItemId: string, requested: number, inProgress: number, draft: number): LineAllocation {
    const stockOnHand = 0;
    const ordered = 0;
    return {
      requisitionItemId,
      requested,
      stockOnHand,
      inProgress: round3(inProgress),
      ordered,
      draft: round3(draft),
      balance: Math.max(0, round3(requested - stockOnHand - inProgress - ordered)),
    };
  }

  private async sumByLine(
    em: EntityManager, organizationId: string, ids: string[], statuses: readonly RfqStatus[],
    except: AllocationExclusion | null, latestOnly: boolean,
  ): Promise<Map<string, number>> {
    const qb = em.createQueryBuilder(RfqItem, 'i')
      .innerJoin(Rfq, 'rfq', 'rfq.id = i.rfqId')
      .select('i.requisitionItemId', 'requisitionItemId')
      .addSelect('SUM(i.rfqQuantity)', 'qty')
      .where('i.organizationId = :organizationId', { organizationId })
      .andWhere('i.requisitionItemId IN (:...ids)', { ids })
      .andWhere('rfq.isDeleted = :no', { no: false })
      .andWhere('rfq.status IN (:...statuses)', { statuses: [...statuses] })
      .groupBy('i.requisitionItemId');
    if (latestOnly) qb.andWhere('rfq.isLatestRevision = :latest', { latest: true });
    if (except?.rfqId) qb.andWhere('rfq.id <> :exceptRfqId', { exceptRfqId: except.rfqId });
    if (except?.masterId) qb.andWhere('(rfq.masterId IS NULL OR rfq.masterId <> :exceptMasterId)', { exceptMasterId: except.masterId });
    const rows = await qb.getRawMany<{ requisitionItemId: string; qty: string }>();
    return new Map(rows.map((r) => [r.requisitionItemId, Number(r.qty)]));
  }
}
