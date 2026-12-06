import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { RfqAccessAuditLog } from './rfq-access-audit-log.entity';
import { RfqAccessEvent } from './rfq-access-audit.enums';

export interface RfqAccessEntry {
  organizationId: string;
  eventType: RfqAccessEvent;
  rfqId?: string | null;
  projectId?: string | null;
  vendorId?: string | null;
  userId?: string | null;
  userType?: string | null;
  userEmail?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  sealedBid?: boolean | null;
  bidOpeningStatus?: string | null;
  pricesVisible?: boolean | null;
  accessGranted?: boolean;
  denialReason?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** Counts and identifiers only — never passwords, OTPs, tokens or prices. */
  metadata?: Record<string, unknown> | null;
}

/** One row of an RFQ's access history (no user agent, metadata or other internals). */
export interface RfqAccessHistoryRow {
  id: string;
  accessedAt: Date;
  eventType: RfqAccessEvent;
  revisionNo: number | null;
  userEmail: string | null;
  userType: string | null;
  resourceType: string | null;
  sealedBid: boolean | null;
  bidOpeningStatus: string | null;
  pricesVisible: boolean | null;
  accessGranted: boolean;
  denialReason: string | null;
  ipAddress: string | null;
}

export interface RfqAccessHistorySummary {
  /** Opens of the RFQ / bid opening screen. */
  views: number;
  /** Distinct people who opened it. */
  viewers: number;
  /** Opens while it was a sealed bid. */
  sealedViews: number;
  /** Opens of a sealed bid with the prices visible. */
  priceViews: number;
  /** Refused attempts (not authorized, wrong password, …). */
  refused: number;
  downloads: number;
}

/** Request details for an audit row. */
export interface AccessContext { ip?: string | null; userAgent?: string | null }

export const accessContextOf = (req: any): AccessContext => ({
  ip: req?.ip ?? null,
  userAgent: req?.headers?.['user-agent'] ?? null,
});

/** Keys that must never reach the audit table, whatever a caller passes. */
const FORBIDDEN_KEYS = /pass|otp|token|secret|ticket|price|amount|total|charge/i;

/**
 * Append-only RFQ access audit. `record` inserts a row and never throws —
 * auditing must not break the action it describes (a failure is logged).
 */
@Injectable()
export class RfqAccessAuditService {
  constructor(
    @InjectRepository(RfqAccessAuditLog) private readonly repo: Repository<RfqAccessAuditLog>,
    private readonly logger: CustomLoggerService,
  ) {}

  async record(entry: RfqAccessEntry): Promise<void> {
    try {
      await this.repo.insert({
        organizationId: entry.organizationId,
        eventType: entry.eventType,
        rfqId: entry.rfqId ?? null,
        projectId: entry.projectId ?? null,
        vendorId: entry.vendorId ?? null,
        userId: entry.userId ?? null,
        userType: entry.userType ?? null,
        userEmail: entry.userEmail?.slice(0, 255) ?? null,
        resourceType: entry.resourceType ?? null,
        resourceId: entry.resourceId ?? null,
        sealedBid: entry.sealedBid ?? null,
        bidOpeningStatus: entry.bidOpeningStatus ?? null,
        pricesVisible: entry.pricesVisible ?? null,
        accessGranted: entry.accessGranted ?? true,
        denialReason: entry.denialReason?.slice(0, 255) ?? null,
        ipAddress: entry.ip?.slice(0, 64) ?? null,
        userAgent: entry.userAgent?.slice(0, 255) ?? null,
        metadata: RfqAccessAuditService.safeMetadata(entry.metadata),
      });
    } catch (err) {
      this.logger.error(`RFQ access audit (${entry.eventType}) not recorded: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : String(err));
    }
  }

  /** Drops any key that could carry a secret or a price. */
  static safeMetadata(metadata: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
    if (!metadata) return null;
    const out = Object.fromEntries(Object.entries(metadata).filter(([k]) => !FORBIDDEN_KEYS.test(k)));
    return Object.keys(out).length ? out : null;
  }

/**
   * The access history of an RFQ across all its revisions (who opened it,
   * downloaded it, saw or was refused the prices of a sealed bid, bid-opening
   * steps), newest first, with the revision each row belongs to and totals.
   */
  async historyForRfq(
    organizationId: string, rfqId: string, page = 1, limit = 50,
  ): Promise<{ items: RfqAccessHistoryRow[]; total: number; page: number; limit: number; summary: RfqAccessHistorySummary }> {
    const take = Math.min(Math.max(limit, 1), 200);
    const skip = (Math.max(page, 1) - 1) * take;
    // Every revision of the RFQ that rfqId belongs to (same master), inside the organization.
    const revisions: Array<{ id: string; revisionNo: number }> = await this.repo.manager.query(
      'SELECT r2.id, r2.revisionNo FROM rfqs r1 JOIN rfqs r2 ON r2.organizationId = r1.organizationId '
      + 'AND (r2.id = r1.id OR (r1.masterId IS NOT NULL AND r2.masterId = r1.masterId)) '
      + 'WHERE r1.id = ? AND r1.organizationId = ?', [rfqId, organizationId]);
    const empty = { views: 0, viewers: 0, sealedViews: 0, priceViews: 0, refused: 0, downloads: 0 };
    if (!revisions.length) return { items: [], total: 0, page: Math.max(page, 1), limit: take, summary: empty };
    const ids = revisions.map((r) => r.id);
    const revisionOf = new Map(revisions.map((r) => [r.id, Number(r.revisionNo)]));

    const [rows, total] = await this.repo.createQueryBuilder('a')
      .where('a.organizationId = :organizationId', { organizationId })
      .andWhere('a.rfqId IN (:...ids)', { ids })
      .orderBy('a.accessedAt', 'DESC').skip(skip).take(take)
      .getManyAndCount();

    const VIEW_EVENTS = [RfqAccessEvent.RFQ_OPENED, RfqAccessEvent.PRICES_VIEWED, RfqAccessEvent.PRICES_RESTRICTED, RfqAccessEvent.BID_OPENING_VIEWED];
    const agg = await this.repo.createQueryBuilder('a')
      .select('SUM(a.eventType IN (:...views))', 'views')
      .addSelect('COUNT(DISTINCT CASE WHEN a.eventType IN (:...views) THEN COALESCE(a.userId, a.userEmail) END)', 'viewers')
      .addSelect('SUM(a.eventType IN (:...views) AND a.sealedBid = 1)', 'sealedViews')
      .addSelect('SUM(a.eventType = :priced)', 'priceViews')
      .addSelect('SUM(a.accessGranted = 0)', 'refused')
      .addSelect('SUM(a.eventType = :pdf)', 'downloads')
      .where('a.organizationId = :organizationId', { organizationId })
      .andWhere('a.rfqId IN (:...ids)', { ids })
      .setParameters({ views: VIEW_EVENTS, priced: RfqAccessEvent.PRICES_VIEWED, pdf: RfqAccessEvent.RFQ_PDF_DOWNLOADED })
      .getRawOne();
    const n = (v: unknown) => Number(v ?? 0) || 0;
    return {
      items: rows.map((r) => ({
        id: r.id, accessedAt: r.accessedAt, eventType: r.eventType, revisionNo: revisionOf.get(r.rfqId ?? '') ?? null,
        userEmail: r.userEmail, userType: r.userType, resourceType: r.resourceType,
        sealedBid: r.sealedBid, bidOpeningStatus: r.bidOpeningStatus, pricesVisible: r.pricesVisible,
        accessGranted: r.accessGranted, denialReason: r.denialReason, ipAddress: r.ipAddress,
      })),
      total, page: Math.max(page, 1), limit: take,
      summary: {
        views: n(agg?.views), viewers: n(agg?.viewers), sealedViews: n(agg?.sealedViews),
        priceViews: n(agg?.priceViews), refused: n(agg?.refused), downloads: n(agg?.downloads),
      },
    };
  }

  async forRfq(organizationId: string, rfqId: string, page = 1, limit = 50): Promise<{ items: RfqAccessAuditLog[]; total: number; page: number; limit: number }> {
    const take = Math.min(Math.max(limit, 1), 200);
    const skip = (Math.max(page, 1) - 1) * take;
    const [items, total] = await this.repo.findAndCount({
      where: { organizationId, rfqId }, order: { accessedAt: 'DESC' }, take, skip,
    });
    return { items, total, page: Math.max(page, 1), limit: take };
  }
}
