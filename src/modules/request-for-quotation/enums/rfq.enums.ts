// Lifecycle of one RFQ REVISION (the RFQ number is shared by all its revisions).
//
//   DRAFT       written by the company buyer; every buyer tab can change
//   ISSUED      sent to every selected vendor (each emailed separately); vendors acknowledge and respond
//   COMPLETED / APPROVED   closed by the buyer — nothing changes any more
//   CANCELLED   withdrawn by the buyer; its quantities return to the requisitions
//   SUPERSEDED  a newer revision of the same RFQ has been issued: read-only history
//
// Each vendor's progress is on its rfq_vendors row (RfqVendorStatus). ACKNOWLEDGED,
// DECLINED and QUOTED are kept only for RFQs saved before multi-vendor RFQs; the
// start-up migration moves them to the vendor row.
export enum RfqStatus {
  DRAFT        = 'DRAFT',
  ISSUED       = 'ISSUED',
  /** @deprecated legacy single-vendor status — see RfqVendorStatus. */
  ACKNOWLEDGED = 'ACKNOWLEDGED',
  /** @deprecated legacy single-vendor status — see RfqVendorStatus. */
  DECLINED     = 'DECLINED',
  /** @deprecated legacy single-vendor status — see RfqVendorStatus. */
  QUOTED       = 'QUOTED',
  COMPLETED    = 'COMPLETED',
  APPROVED     = 'APPROVED',
  CANCELLED    = 'CANCELLED',
  SUPERSEDED   = 'SUPERSEDED',
}

/** One vendor's progress on one RFQ revision. */
export enum RfqVendorStatus {
  /** Selected on a draft; not sent yet. */
  INVITED      = 'INVITED',
  /** The revision was issued and emailed to the vendor. */
  ISSUED       = 'ISSUED',
  /** The vendor will participate and quote (RFQ Acknowledgement Form): it can respond. */
  ACKNOWLEDGED = 'ACKNOWLEDGED',
  /** The vendor will not participate / not quote. */
  DECLINED     = 'DECLINED',
  /** The vendor submitted its response; it can still revise it while the revision is open. */
  RESPONDED    = 'RESPONDED',
}

/** Delivery of the RFQ email to one vendor. */
export enum RfqEmailStatus {
  NOT_SENT = 'NOT_SENT',
  PENDING  = 'PENDING',
  SENT     = 'SENT',
  FAILED   = 'FAILED',
}

/** Whether the vendor quotes a line (partial bidding). */
export enum RfqBidStatus {
  BID        = 'BID',
  NOT_TO_BID = 'NOT_TO_BID',
}

export enum RfqDeviationCategory {
  TECHNICAL  = 'TECHNICAL',
  COMMERCIAL = 'COMMERCIAL',
}

/** While a vendor can change its response: once acknowledged (until the revision closes or is superseded). */
export const RFQ_VENDOR_RESPONSE_STATUSES: readonly RfqVendorStatus[] = [
  RfqVendorStatus.ACKNOWLEDGED, RfqVendorStatus.RESPONDED,
];

/** While the buyer can still change the compliance requirements: until the revision is completed or approved. */
export const RFQ_COMPLIANCE_EDITABLE_STATUSES: readonly RfqStatus[] = [RfqStatus.DRAFT, RfqStatus.ISSUED];

/** Statuses the buyer can move the LATEST revision to by hand, from each status. */
export const RFQ_STATUS_TRANSITIONS: Record<RfqStatus, RfqStatus[]> = {
  [RfqStatus.DRAFT]: [RfqStatus.CANCELLED],
  [RfqStatus.ISSUED]: [RfqStatus.COMPLETED, RfqStatus.APPROVED, RfqStatus.CANCELLED],
  [RfqStatus.ACKNOWLEDGED]: [RfqStatus.CANCELLED],
  [RfqStatus.DECLINED]: [RfqStatus.CANCELLED],
  [RfqStatus.QUOTED]: [RfqStatus.COMPLETED, RfqStatus.APPROVED, RfqStatus.CANCELLED],
  [RfqStatus.COMPLETED]: [RfqStatus.APPROVED],
  [RfqStatus.APPROVED]: [],
  [RfqStatus.CANCELLED]: [],
  [RfqStatus.SUPERSEDED]: [],
};

/** An RFQ whose quantities no longer count against its requisitions. */
export const RFQ_RELEASED_STATUSES: readonly RfqStatus[] = [RfqStatus.CANCELLED, RfqStatus.SUPERSEDED];
/**
 * Statuses in which a revision RESERVES its quantities against the material
 * requisition lines (an issued RFQ). A draft reserves nothing; a cancelled or
 * superseded revision has released its reservation. Only one revision of an
 * RFQ is ever in one of these statuses (issuing supersedes the older one), and
 * the quantity is reserved once however many vendors the revision goes to.
 */
export const RFQ_RESERVING_STATUSES: readonly RfqStatus[] = [
  RfqStatus.ISSUED, RfqStatus.ACKNOWLEDGED, RfqStatus.QUOTED, RfqStatus.COMPLETED, RfqStatus.APPROVED,
];

/** RFQ numbers: letters / digits first, then letters, digits, spaces, - _ / . (max 50). */
/** Generated RFQ numbers: project prefix (3) + this many digits — ANT0000001. */
export const RFQ_NUMBER_DIGITS = 7;
export const RFQ_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 \-_/.]{0,49}$/;

/** Where a price-schedule line came from (also the RFQ's material source, chosen on the RFQ Letter). */
export enum RfqItemSource {
  MATERIAL_REQUISITION = 'MATERIAL_REQUISITION',
  MATERIAL_MASTER      = 'MATERIAL_MASTER',
  /** Lines of earlier Purchase Orders — reserved: there is no Purchase Order module yet, so it is refused. */
  PURCHASE_ORDER       = 'PURCHASE_ORDER',
  /** Lines read from an uploaded material list (Excel / CSV), or one lump-sum line for a PDF list. Budgetary RFQs only. */
  FILE_UPLOAD          = 'FILE_UPLOAD',
}

/** Sources the API accepts today (PURCHASE_ORDER waits for the Purchase Order module). */
export const AVAILABLE_ITEM_SOURCES: readonly RfqItemSource[] = [
  RfqItemSource.MATERIAL_REQUISITION, RfqItemSource.MATERIAL_MASTER, RfqItemSource.FILE_UPLOAD,
];
export const PURCHASE_ORDER_SOURCE_MESSAGE = 'Purchase Orders are not available yet — choose another material source';
export const FILE_UPLOAD_TYPE_MESSAGE = 'Uploading a material list is allowed only for Budgetary RFQs';


/** Type of Bid: what the vendor bids (shown as "Type of Bid"; stored in rfqs.ndaScope). */
export enum RfqNdaScope {
  TECHNICAL                = 'TECHNICAL',
  COMMERCIAL               = 'COMMERCIAL',
  TECHNICAL_AND_COMMERCIAL = 'TECHNICAL_AND_COMMERCIAL',
  BUDGETARY = 'BUDGETARY',
}

/** A sealed bid is opened by authorizers to release prices, so it only makes sense for a priced type of bid. */
export const SEALED_BID_TYPES: readonly RfqNdaScope[] = [RfqNdaScope.COMMERCIAL, RfqNdaScope.TECHNICAL_AND_COMMERCIAL];
/** Types of bid in which the vendor quotes no prices in the price schedule (Technical: none at all). */
export const PRICE_FREE_TYPES: readonly RfqNdaScope[] = [RfqNdaScope.TECHNICAL];
export const SEALED_BID_TYPE_MESSAGE = 'Sealed Bid is allowed only for Commercial or Technical and Commercial RFQs.';

/** Where in the RFQ package a document belongs. */
export enum RfqDocumentSection {
  TERMS_AND_CONDITIONS      = 'TERMS_AND_CONDITIONS',
  NON_DISCLOSURE_AGREEMENT  = 'NON_DISCLOSURE_AGREEMENT',
  INSTRUCTIONS_TO_BIDDERS   = 'INSTRUCTIONS_TO_BIDDERS',
  SCOPE_ASSOCIATED          = 'SCOPE_ASSOCIATED',
  TECHNICAL_SPECIFICATION   = 'TECHNICAL_SPECIFICATION',
  DRAWING_DATASHEET         = 'DRAWING_DATASHEET',
  /** The uploaded material list (Excel / PDF) of a Budgetary RFQ (material source FILE_UPLOAD). */
  MATERIAL_LIST             = 'MATERIAL_LIST',
  /** The vendor's: chosen from its Vendor Master documents or uploaded. */
  VENDOR_QUALIFICATION      = 'VENDOR_QUALIFICATION',
  /** The vendor's, attached to its RFQ Acknowledgement Form. */
  ACKNOWLEDGEMENT           = 'ACKNOWLEDGEMENT',
  /** The vendor's technical documents of its quotation (Vendor Technical Documents tab), each with an optional short description. */
  VENDOR_TECHNICAL          = 'VENDOR_TECHNICAL',
}

/** Sections the company buyer manages (no rfqVendorId). */
export const BUYER_DOCUMENT_SECTIONS: readonly RfqDocumentSection[] = [
  RfqDocumentSection.TERMS_AND_CONDITIONS,
  RfqDocumentSection.NON_DISCLOSURE_AGREEMENT,
  RfqDocumentSection.INSTRUCTIONS_TO_BIDDERS,
  RfqDocumentSection.SCOPE_ASSOCIATED,
  RfqDocumentSection.TECHNICAL_SPECIFICATION,
  RfqDocumentSection.DRAWING_DATASHEET,
  RfqDocumentSection.MATERIAL_LIST,
];

/** Sections a vendor manages on its own response (rfqVendorId set). */
export const VENDOR_DOCUMENT_SECTIONS: readonly RfqDocumentSection[] = [
  RfqDocumentSection.VENDOR_QUALIFICATION,
  RfqDocumentSection.ACKNOWLEDGEMENT,
  RfqDocumentSection.VENDOR_TECHNICAL,
];

/** Additional Terms a vendor may add to its Commercial Terms. */
export const RFQ_MAX_ADDITIONAL_TERMS = 100;
export interface RfqAdditionalTerm { label: string; terms: string }

/** Vendors on one RFQ revision (a sensible cap for one email batch). */
export const RFQ_MAX_VENDORS = 50;

export enum RfqChecklistSection {
  TECHNICAL  = 'TECHNICAL',
  COMMERCIAL = 'COMMERCIAL',
}

/** Most checklist items one RFQ may carry. */
export const RFQ_CHECKLIST_MAX_ITEMS = 100;

/**
 * The checklist every RFQ starts with; the buyer may add / remove items until
 * the revision is issued. The vendor ticks Yes / No (and says why for No).
 */
export const RFQ_DEFAULT_CHECKLIST: ReadonlyArray<{ section: RfqChecklistSection; key: string; label: string }> = [
  { section: RfqChecklistSection.TECHNICAL, key: 'DATASHEETS', label: 'Datasheets' },
  { section: RfqChecklistSection.TECHNICAL, key: 'COMPLIANCE_MATRIX', label: 'Compliance matrix' },
  { section: RfqChecklistSection.TECHNICAL, key: 'QAP_ITP', label: 'QAP / ITP' },
  { section: RfqChecklistSection.TECHNICAL, key: 'DELIVERY_SCHEDULE', label: 'Delivery schedule' },
  { section: RfqChecklistSection.TECHNICAL, key: 'DEVIATIONS_LIST', label: 'Deviations list' },
  { section: RfqChecklistSection.TECHNICAL, key: 'WARRANTY_DETAILS', label: 'Warranty details' },
  { section: RfqChecklistSection.COMMERCIAL, key: 'PRICE_SCHEDULE', label: 'Price schedule' },
  { section: RfqChecklistSection.COMMERCIAL, key: 'TAXES_DUTIES', label: 'Taxes & duties' },
  { section: RfqChecklistSection.COMMERCIAL, key: 'PAYMENT_TERMS', label: 'Payment terms' },
  { section: RfqChecklistSection.COMMERCIAL, key: 'DELIVERY_TERMS', label: 'Delivery terms' },
  { section: RfqChecklistSection.COMMERCIAL, key: 'VALIDITY_PERIOD', label: 'Validity period' },
  { section: RfqChecklistSection.COMMERCIAL, key: 'COMMERCIAL_DEVIATIONS', label: 'Commercial deviations' },
];

/** Roles that write RFQs (the company buyer). */
export const RFQ_BUYER_ROLES = ['OrganizationAdmin', 'SuperAdmin', 'Manager', 'ProjectManager', 'ProcurementManager'];

/** Roles that can read every RFQ of the organization. */
export const RFQ_READER_ROLES = [...RFQ_BUYER_ROLES, 'DepartmentManager', 'DisciplineLead', 'WarehouseManager', 'QAManager'];

/** The vendor-side account (sees only the RFQs issued to its own vendor). */
export const RFQ_VENDOR_ROLE = ['ExternalUser', 'Vendor'];

export const RFQ_DEFAULT_SUBJECT = 'Request Quotation for [Item/Service Name]';

export const RFQ_DEFAULT_CONTENT =
  'You are invited to submit your quotation for the scope described in this RFQ package. ' +
  'Your quotation must comply with the technical specifications, commercial terms, and submission ' +
  'requirements outlined herein.';

export const RFQ_DEFAULT_INSTRUCTIONS = [
  'Quotation must be submitted in two parts:',
  '  - Technical Offer (Unpriced)',
  '  - Commercial Offer (Priced)',
  'All deviations must be listed in the Deviation Schedule.',
  'Vendor shall acknowledge receipt of RFQ within 24 hours.',
  'All communication shall be directed only to the RFQ contact person.',
  'Late submissions will not be accepted.',
  'Vendor shall confirm compliance with all specifications.',
].join('\n');

/**
 * Commercial Terms (RFQ-COM-001): entered by each VENDOR in its response, never
 * by the buyer. Stored on rfq_vendors.commercialTerms. The first ten keys are the
 * former buyer columns of rfqs (kept read-only for RFQs written before).
 */
export const VENDOR_COMMERCIAL_TERM_KEYS = [
  'pricingFormat', 'incoterms', 'paymentTerms', 'taxesDuties', 'warranty', 'liquidatedDamages',
  'performanceGuarantee', 'insuranceRequirements', 'packingMarking', 'commercialDocumentation', 'remarks',
] as const;
export type VendorCommercialTermKey = typeof VENDOR_COMMERCIAL_TERM_KEYS[number];
export type VendorCommercialTerms = Partial<Record<VendorCommercialTermKey, string | null>>;
/** The rfqs columns the buyer can no longer write. */
export const BUYER_COMMERCIAL_TERM_COLUMNS = VENDOR_COMMERCIAL_TERM_KEYS.filter((k) => k !== 'remarks');
export const BUYER_COMMERCIAL_TERMS_MESSAGE = 'Commercial Terms are entered by the vendors in their responses — the buyer cannot set them.';

/**
 * A vendor's bid record (Bids). One vendor submission gives one record per
 * type of the RFQ: Technical and Commercial → a Technical (unpriced) and a
 * Commercial (priced) record; Technical, Commercial or Budgetary → one record.
 */
export enum RfqBidType {
  TECHNICAL = 'TECHNICAL',
  COMMERCIAL = 'COMMERCIAL',
  BUDGETARY = 'BUDGETARY',
}

/** Where a bid record is: submitted by the vendor, or sent for evaluation by the buyer. */
export enum RfqBidRecordStatus {
  SUBMITTED = 'SUBMITTED',
  IN_EVALUATION = 'IN_EVALUATION',
}

/** The bid records one vendor submission creates, by RFQ type (an RFQ without a type counts as Commercial). */
export function bidTypesFor(ndaScope: RfqNdaScope | null | undefined): RfqBidType[] {
  switch (ndaScope) {
    case RfqNdaScope.TECHNICAL_AND_COMMERCIAL: return [RfqBidType.TECHNICAL, RfqBidType.COMMERCIAL];
    case RfqNdaScope.TECHNICAL: return [RfqBidType.TECHNICAL];
    case RfqNdaScope.BUDGETARY: return [RfqBidType.BUDGETARY];
    default: return [RfqBidType.COMMERCIAL];
  }
}

/** Technical bids carry no prices; Commercial and Budgetary bids do. */
export const isPricedBid = (type: RfqBidType): boolean => type !== RfqBidType.TECHNICAL;
