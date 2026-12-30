import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MasterCodeCounter } from 'src/common/entities/master-code-counter.entity';
import { MasterCodeService } from 'src/common/services/master-code.service';
import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { EmailModule } from 'src/shared/email/email.module';
import { WorkflowTrackingModule } from '../workflow-tracking/workflow-tracking.module';
import { NotificationModule } from '../notification/notification.module';
import { UserProjectMappingModule } from '../user-project-mapping/user-project-mapping.module';
import { ProjectContextModule } from '../project-context/project-context.module';
import { User } from '../user/entity/user.entity';
import { Project } from '../project/entities/project.entity';
import { Client } from '../client/entities/client.entity';
import { Vendor } from '../vendor/entities/vendor.entity';
import { VendorAddress } from '../vendor/entities/vendor-address.entity';
import { VendorDocument } from '../vendor/entities/vendor-document.entity';
import { MaterialRequisition } from '../material-requisition/entities/material-requisition.entity';
import { MaterialRequisitionItem } from '../material-requisition/entities/material-requisition-item.entity';
import { MaterialRequisitionDocument } from '../material-requisition/entities/material-requisition-document.entity';
import { MaterialRequisitionCompliance } from '../material-requisition/entities/material-requisition-compliance.entity';
import { MaterialRequisitionDeviation } from '../material-requisition/entities/material-requisition-deviation.entity';
import { MaterialRequisitionParticipant } from '../material-requisition/entities/material-requisition-participant.entity';
import { Material } from '../material/entities/material.entity';
import { Rfq } from './entities/rfq.entity';
import { RfqRequisition } from './entities/rfq-requisition.entity';
import { RfqItem } from './entities/rfq-item.entity';
import { RfqDocument } from './entities/rfq-document.entity';
import { RfqOtherCharge } from './entities/rfq-other-charge.entity';
import { RfqChecklistItem } from './entities/rfq-checklist-item.entity';
import { RfqCompliance } from './entities/rfq-compliance.entity';
import { RfqDeviation } from './entities/rfq-deviation.entity';
import { RfqAcknowledgement } from './entities/rfq-acknowledgement.entity';
import { RfqMaster } from './entities/rfq-master.entity';
import { RfqVendor } from './entities/rfq-vendor.entity';
import { RfqVendorItemQuote } from './entities/rfq-vendor-item-quote.entity';
import { RfqVendorOtherCharge } from './entities/rfq-vendor-other-charge.entity';
import { RfqVendorChecklistItem } from './entities/rfq-vendor-checklist-item.entity';
import { RfqVendorComplianceAnswer } from './entities/rfq-vendor-compliance-answer.entity';
import { RfqVendorDeviation } from './entities/rfq-vendor-deviation.entity';
import { RfqResponseShare } from './entities/rfq-response-share.entity';
import { RfqAccessService } from './rfq-access.service';
import { RfqVendorResponseService } from './rfq-vendor-response.service';
import { RfqShareService } from './rfq-share.service';
import { RfqLegacyMigrationService } from './rfq-legacy-migration.service';
import { RfqService } from './rfq.service';
import { RfqNotificationService } from './rfq-notification.service';
import { RfqPdfService } from './rfq-pdf.service';
import { RfqController } from './rfq.controller';
import { RequisitionAllocationService } from './requisition-allocation.service';
import { RfqMaterialLinkService } from './rfq-material-link.service';
import { RfqBid } from './entities/rfq-bid.entity';
import { RfqBidService } from './rfq-bid.service';
import { RfqBidController } from './rfq-bid.controller';
import { MaterialCodeService } from '../material/material-code.service';
import { MaterialCodeCounter } from '../material/entities/material-code-counter.entity';
import { MaterialCategory } from '../material-category/entities/material-category.entity';
import { MaterialGroup } from '../material-group/entities/material-group.entity';
import { UnitOfMeasurement } from '../unit-of-measurement/entities/unit-of-measurement.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Rfq, RfqMaster, RfqRequisition, RfqItem, RfqDocument, RfqCompliance,
      // Each vendor's response on a revision.
      RfqVendor, RfqVendorItemQuote, RfqVendorOtherCharge, RfqVendorChecklistItem, RfqVendorComplianceAnswer,
      RfqVendorDeviation, RfqResponseShare,
      // Bids: each vendor submission's bid records (Technical / Commercial / Budgetary).
      RfqBid,
      // Single-vendor tables of RFQs saved before (read by RfqLegacyMigrationService).
      RfqOtherCharge, RfqChecklistItem, RfqDeviation, RfqAcknowledgement,
      MaterialRequisition, MaterialRequisitionItem, MaterialRequisitionDocument,
      MaterialRequisitionCompliance, MaterialRequisitionDeviation, MaterialRequisitionParticipant,
      // Price-schedule lines picked straight from the Material Master; uploaded lines are linked
      // to it (and missing materials added, with their category / group / unit) when saved.
      Material, MaterialCodeCounter, MaterialCategory, MaterialGroup, UnitOfMeasurement,
      Project, Client, Vendor, VendorAddress, VendorDocument, User, MasterCodeCounter,
    ]),
    // The RFQ emails (each vendor separately), the buyer's notice and shared responses.
    EmailModule,
    // RFQ steps join the requisition's workflow timeline (trackingId).
    WorkflowTrackingModule,
    NotificationModule,
    // Only projects the buyer can see.
    UserProjectMappingModule,
    // The active project of company users.
    ProjectContextModule,
  ],
  providers: [
    MasterCodeService, CloudStorageService, RfqAccessService, RfqService, RfqVendorResponseService, RfqShareService,
    RfqNotificationService, RfqPdfService, RfqLegacyMigrationService, RequisitionAllocationService,
    MaterialCodeService, RfqMaterialLinkService, RfqBidService,
  ],
  controllers: [RfqController, RfqBidController],
  exports: [RfqService, RequisitionAllocationService],
})
export class RfqModule {}
