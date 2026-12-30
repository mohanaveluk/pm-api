import { Injectable } from '@nestjs/common';
import { EmailService } from 'src/shared/email/email.service';
import { EmailType } from 'src/shared/email/enums/email.enums';
import {
  RfqBidEvaluationData, rfqBidEvaluationSubject, rfqBidEvaluationTemplate,
  rfqChangedSubject, rfqChangedTemplate, rfqIssuedSubject, rfqIssuedTemplate, rfqResponseSharedSubject, rfqResponseSharedTemplate, rfqResponseSubmittedSubject,
  rfqResponseSubmittedTemplate,
} from 'src/shared/email/templates/rfq-issued-template';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { RfqBidStatus, RfqDeviationCategory, RfqNdaScope } from './enums/rfq.enums';
import { RfqResponseDto, RfqShareRecipientOptionDto, RfqVendorEntryDto, RfqVendorResponseDetailDto } from './dto/rfq-response.dto';

const NDA_LABELS: Record<string, string> = {
  [RfqNdaScope.TECHNICAL]: 'Technical',
  [RfqNdaScope.COMMERCIAL]: 'Commercial',
  [RfqNdaScope.TECHNICAL_AND_COMMERCIAL]: 'Technical and Commercial',
  [RfqNdaScope.BUDGETARY]: 'Budgetary',
};

/** How one email went. */
export interface RfqEmailResult {
  sent: boolean;
  error?: string;
}

interface Sender { userId?: string | null; email?: string | null; name?: string | null }

/**
 * RFQ emails. Each vendor, buyer or user gets its own email — recipients never
 * see one another. Every method reports how the email went and never throws:
 * a failed email never undoes the step that triggered it.
 */
@Injectable()
export class RfqNotificationService {
  constructor(
    private readonly emailService: EmailService,
    private readonly logger: CustomLoggerService,
  ) {}

  private url(path: string): string {
    return `${(process.env.FRONTEND_URL ?? '').replace(/\/$/, '')}${path}`;
  }

  /** The buyer's RFQ screen. */
  viewUrl(id: string): string { return this.url(`/rfqs/${id}`); }
  /** The vendor's screens (external users sign in first, then land here). */
  vendorViewUrl(id: string): string { return this.url(`/vendor-rfqs/${id}`); }
  acknowledgeUrl(id: string): string { return this.url(`/vendor-rfqs/${id}/acknowledge`); }

  /** Issued: one vendor gets the RFQ letter with Acknowledge and View buttons; the buyer contact is copied. */
  async issued(rfq: RfqResponseDto, vendor: RfqVendorEntryDto, organizationId: string, sender: Sender): Promise<RfqEmailResult> {
    const to = vendor.vendorEmail;
    if (!to) return { sent: false, error: 'The vendor has no email address in the Vendor Master' };
    const data = {
      rfqNumber: rfq.rfqNumber,
      revisionNo: rfq.revisionNo,
      subject: rfq.subject ?? 'Request for Quotation',
      content: rfq.content,
      vendorName: vendor.vendorName,
      vendorAddress: vendor.vendorAddress,
      projectCode: rfq.projectCode,
      projectName: rfq.projectName,
      clientName: rfq.clientName,
      requisitions: rfq.requisitions.map((r) => r.mrNumber),
      issueDate: rfq.issueDate,
      bidClosingDate: rfq.bidClosingDate,
      itemCount: rfq.items.length,
      lines: rfq.items.map((i) => ({
        lineNumber: i.lineNumber, itemCode: i.itemCode, description: i.description, uom: i.uom, rfqQuantity: i.rfqQuantity,
      })),
      contactName: rfq.contactName,
      contactEmail: rfq.contactEmail,
      contactPhone: rfq.contactPhone,
      trackingId: rfq.trackingId,
      acknowledgeUrl: this.acknowledgeUrl(rfq.id),
      viewUrl: this.vendorViewUrl(rfq.id),
    };
    const cc = rfq.contactEmail && rfq.contactEmail.toLowerCase() !== to.toLowerCase() ? rfq.contactEmail : undefined;
    return this.send({
      to: [to], cc, subject: rfqIssuedSubject(data), html: rfqIssuedTemplate(data), emailType: EmailType.SEND_RFQ_TO_VENDOR,
      sender, organizationId, rfqId: rfq.id,
      metadata: { rfqNumber: rfq.rfqNumber, revisionNo: rfq.revisionNo, trackingId: rfq.trackingId, vendorId: vendor.vendorId, rfqVendorId: vendor.id },
    });
  }

  /**
   * An issued RFQ was changed in place (or its bid closing date extended):
   * one vendor is told what changed. A submitted quotation stays valid.
   */
  async changed(
    rfq: RfqResponseDto, vendor: RfqVendorEntryDto, organizationId: string, sender: Sender,
    change: { changes: string[]; previousBidClosingDate?: string | null; reason?: string | null; submitted: boolean },
  ): Promise<RfqEmailResult> {
    const to = vendor.vendorEmail;
    if (!to) return { sent: false, error: 'The vendor has no email address in the Vendor Master' };
    const data = {
      rfqNumber: rfq.rfqNumber,
      revisionNo: rfq.revisionNo,
      subject: rfq.subject ?? null,
      vendorName: vendor.vendorName,
      projectCode: rfq.projectCode,
      projectName: rfq.projectName,
      changes: change.changes,
      bidClosingDate: rfq.bidClosingDate,
      previousBidClosingDate: change.previousBidClosingDate ?? null,
      reason: change.reason ?? null,
      submitted: change.submitted,
      changedBy: sender.email ?? null,
      trackingId: rfq.trackingId,
      viewUrl: this.vendorViewUrl(rfq.id),
    };
    const cc = rfq.contactEmail && rfq.contactEmail.toLowerCase() !== to.toLowerCase() ? rfq.contactEmail : undefined;
    return this.send({
      to: [to], cc, subject: rfqChangedSubject(data), html: rfqChangedTemplate(data), emailType: EmailType.RFQ_AMENDMENT,
      sender, organizationId, rfqId: rfq.id,
      metadata: {
        rfqNumber: rfq.rfqNumber, revisionNo: rfq.revisionNo, trackingId: rfq.trackingId, vendorId: vendor.vendorId, rfqVendorId: vendor.id,
        changes: change.changes,
      },
    });
  }

  /** A vendor submitted (or updated) its response: the buyer is told, with a summary. */
  async responseSubmitted(
    rfq: RfqResponseDto, response: RfqVendorResponseDetailDto, organizationId: string, buyers: string[],
    sender: Sender, resubmitted: boolean,
  ): Promise<RfqEmailResult> {
    const to = [...new Set(buyers.filter(Boolean).map((e) => e.toLowerCase()))];
    if (!to.length) return { sent: false, error: 'No buyer to notify' };
    const answers = response.complianceAnswers;
    const data = {
      rfqNumber: rfq.rfqNumber,
      revisionNo: rfq.revisionNo,
      subject: rfq.subject,
      vendorName: response.vendorName,
      projectCode: rfq.projectCode,
      projectName: rfq.projectName,
      clientName: rfq.clientName,
      bidClosingDate: rfq.bidClosingDate,
      submittedBy: sender.email ?? '',
      submittedAt: response.respondedAt ?? new Date(),
      resubmitted,
      quotedCurrency: response.quotedCurrency,
      quotedTotal: response.quotedTotal,
      quotedTotalUsd: response.quotedTotalUsd,
      itemCount: rfq.items.length,
      pricedCount: response.bidCount,
      compliant: answers.filter((c) => c.compliant === true).length,
      nonCompliant: answers.filter((c) => c.compliant === false).length,
      deviationCount: response.deviations.length,
      checklistProvided: response.checklist.filter((c) => c.provided === true).length,
      checklistTotal: response.checklist.length,
      trackingId: rfq.trackingId,
      viewUrl: this.viewUrl(rfq.id),
    };
    return this.send({
      to, subject: rfqResponseSubmittedSubject(data), html: rfqResponseSubmittedTemplate(data),
      emailType: EmailType.RFQ_QUOTATION_RECEIVED, sender, organizationId, rfqId: rfq.id,
      metadata: { rfqNumber: rfq.rfqNumber, revisionNo: rfq.revisionNo, trackingId: rfq.trackingId, rfqVendorId: response.id, resubmitted },
    });
  }

  /** "Share Response": one material requisition user gets a vendor's response (prices only if included). */
  async responseShared(
    rfq: RfqResponseDto, response: RfqVendorResponseDetailDto, includePrices: boolean, recipient: RfqShareRecipientOptionDto,
    message: string | null, organizationId: string, sender: Sender,
  ): Promise<RfqEmailResult> {
    const quotes = new Map(response.quotes.map((q) => [q.rfqItemId, q]));
    const requirement = new Map(rfq.compliances.map((c) => [c.id, c.requirement]));
    const dev = (category: RfqDeviationCategory) => response.deviations.filter((d) => d.category === category).map((d) => ({
      clauseNo: d.clauseNo, rfqRequirement: d.rfqRequirement, vendorDeviation: d.vendorDeviation, justification: d.justification,
    }));
    const data = {
      recipientName: recipient.name,
      sharedByName: sender.name || sender.email || 'The buyer',
      sharedByEmail: sender.email ?? '',
      message,
      rfqNumber: rfq.rfqNumber,
      revisionNo: rfq.revisionNo,
      subject: rfq.subject,
      projectCode: rfq.projectCode,
      projectName: rfq.projectName,
      requisitions: rfq.requisitions.map((r) => r.mrNumber),
      vendorName: response.vendorName,
      respondedAt: response.respondedAt,
      includePrices,
      quotedCurrency: includePrices ? response.quotedCurrency : null,
      quotedTotal: includePrices ? response.quotedTotal : null,
      lines: rfq.items.map((i) => {
        const q = quotes.get(i.id);
        return {
          lineNumber: i.lineNumber, itemCode: i.itemCode, description: i.description, uom: i.uom, rfqQuantity: i.rfqQuantity,
          bid: q?.bidStatus === RfqBidStatus.BID ? 'Bid' : q?.bidStatus === RfqBidStatus.NOT_TO_BID ? 'No Bid' : 'Not answered',
          deliveryDuration: q?.deliveryDuration ?? null,
          remarks: q?.remarks ?? null,
          ...(includePrices ? { unitPrice: q?.unitPrice ?? null, totalPrice: q?.totalPrice ?? null } : {}),
        };
      }),
      compliant: response.complianceAnswers.filter((c) => c.compliant === true).length,
      nonCompliant: response.complianceAnswers.filter((c) => c.compliant === false).length,
      nonCompliantItems: response.complianceAnswers.filter((c) => c.compliant === false)
        .map((c) => ({ requirement: requirement.get(c.rfqComplianceId) ?? '', remarks: c.remarks })),
      technicalDeviations: dev(RfqDeviationCategory.TECHNICAL),
      commercialDeviations: dev(RfqDeviationCategory.COMMERCIAL),
      checklistProvided: response.checklist.filter((c) => c.provided === true).length,
      checklistTotal: response.checklist.length,
      qualificationDocuments: response.qualificationDocuments.map((d) => ({ name: d.documentName, url: d.documentUrl })),
      trackingId: rfq.trackingId,
    };
    return this.send({
      to: [recipient.email], subject: rfqResponseSharedSubject(data), html: rfqResponseSharedTemplate(data),
      emailType: EmailType.RFQ_QUOTATION_RECEIVED, sender, organizationId, rfqId: rfq.id,
      metadata: { rfqNumber: rfq.rfqNumber, revisionNo: rfq.revisionNo, rfqVendorId: response.id, shared: true, includePrices },
    });
  }

  /** Bids: a bid was sent for evaluation — one email to each approver (no prices). */
  async bidSentForEvaluation(
    rfqId: string, data: Omit<RfqBidEvaluationData, 'recipientName' | 'viewUrl'>,
    recipient: { name: string; email: string }, organizationId: string, sender: Sender, bidId: string,
  ): Promise<RfqEmailResult> {
    const full: RfqBidEvaluationData = { ...data, recipientName: recipient.name, viewUrl: this.url(`/bids/${rfqId}`) };
    return this.send({
      to: [recipient.email], subject: rfqBidEvaluationSubject(full), html: rfqBidEvaluationTemplate(full),
      emailType: EmailType.RFQ_BID_SENT_FOR_EVALUATION, sender, organizationId, rfqId,
      metadata: { rfqNumber: data.rfqNumber, revisionNo: data.revisionNo, trackingId: data.trackingId, bidId, bidNumber: data.bidNumber, bidType: data.bidType },
    });
  }

  private async send(o: {
    to: string[]; cc?: string; subject: string; html: string; emailType: EmailType; sender: Sender;
    organizationId: string; rfqId: string; metadata: Record<string, unknown>;
  }): Promise<RfqEmailResult> {
    try {
      const sent = await this.emailService.sendEmail({
        to: o.to,
        cc: o.cc,
        subject: o.subject,
        html: o.html,
        emailType: o.emailType,
        fromUserId: o.sender.userId ?? null,
        createdBy: o.sender.email ?? null,
        organizationId: o.organizationId,
        reference: { type: 'RFQ', id: o.rfqId },
        metadata: o.metadata,
      });
      if (!sent) {
        this.logger.warn(`RFQ email "${o.subject}" to ${o.to.join(', ')} was not sent`, RfqNotificationService.name);
        return { sent: false, error: 'The mail server did not accept the email' };
      }
      return { sent: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to send RFQ email "${o.subject}" to ${o.to.join(', ')}: ${error}`, err instanceof Error ? err.stack : error);
      return { sent: false, error };
    }
  }
}
