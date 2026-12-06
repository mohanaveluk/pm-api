/** What happened (rfq_access_audit_logs.eventType — a MySQL ENUM: a new value needs an ALTER in production). */
export enum RfqAccessEvent {
  RFQ_OPENED                = 'RFQ_OPENED',
  RFQ_PDF_DOWNLOADED        = 'RFQ_PDF_DOWNLOADED',
  PRICES_VIEWED             = 'PRICES_VIEWED',
  PRICES_RESTRICTED         = 'PRICES_RESTRICTED',
  BID_OPENING_VIEWED        = 'BID_OPENING_VIEWED',
  AUTHORIZATION_SUCCEEDED   = 'AUTHORIZATION_SUCCEEDED',
  AUTHORIZATION_FAILED      = 'AUTHORIZATION_FAILED',
  PRICES_RELEASED           = 'PRICES_RELEASED',
  BID_OPENING_CANCELLED     = 'BID_OPENING_CANCELLED',
  OTP_REQUESTED             = 'OTP_REQUESTED',
  OTP_VERIFIED              = 'OTP_VERIFIED',
  OTP_FAILED                = 'OTP_FAILED',
  BID_PASSWORD_SET          = 'BID_PASSWORD_SET',
  UNAUTHORIZED_ACCESS       = 'UNAUTHORIZED_ACCESS',
}

/** Who may read the audit trail. */
export const RFQ_AUDIT_READER_ROLES = ['OrganizationAdmin', 'SuperAdmin'];
