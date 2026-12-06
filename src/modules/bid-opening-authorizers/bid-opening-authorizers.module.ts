import { Module } from '@nestjs/common';
import { ProjectContextModule } from '../project-context/project-context.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailModule } from 'src/shared/email/email.module';
import { WorkflowTrackingModule } from '../workflow-tracking/workflow-tracking.module';
import { NotificationModule } from '../notification/notification.module';
import { Project } from '../project/entities/project.entity';
import { User } from '../user/entity/user.entity';
import { RoleEntity } from '../user/entity/roles.entity';
import { Rfq } from '../request-for-quotation/entities/rfq.entity';
import { RfqVendor } from '../request-for-quotation/entities/rfq-vendor.entity';
import { RfqAccessAuditModule } from '../rfq-access-audit/rfq-access-audit.module';
import { BidOpeningCredential } from './entities/bid-opening-credential.entity';
import { BidOpeningPasswordService } from './bid-opening-password.service';
import { BidOpeningAuthorization } from './entities/bid-opening-authorization.entity';
import { BidOpeningAuthorizedUser } from './entities/bid-opening-authorized-user.entity';
import { AuthorizedUserAccount } from './entities/authorized-user-account.entity';
import { BidOpeningSession } from './entities/bid-opening-session.entity';
import { BidOpeningSessionParticipant } from './entities/bid-opening-session-participant.entity';
import { BidOpeningAuthorizersService } from './bid-opening-authorizers.service';
import { BidOpeningSessionService } from './bid-opening-session.service';
import { BidOpeningAuthorizersController, BidOpeningController, BidOpeningSessionController } from './bid-opening-authorizers.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BidOpeningAuthorization, BidOpeningAuthorizedUser, AuthorizedUserAccount, BidOpeningSession, BidOpeningSessionParticipant,
      BidOpeningCredential, Project, User, RoleEntity, Rfq, RfqVendor,
    ]),
    // Invitation / activation emails (same design as the RFQ emails).
    EmailModule,
    // Company users open sealed bids of their active project.
    ProjectContextModule,
    // Every change is a workflow step; bid openings join the RFQ's timeline.
    WorkflowTrackingModule,
    NotificationModule,
    // Append-only audit of every bid-opening step (and of RFQ price access).
    RfqAccessAuditModule,
  ],
  providers: [BidOpeningAuthorizersService, BidOpeningSessionService, BidOpeningPasswordService],
  controllers: [BidOpeningAuthorizersController, BidOpeningSessionController, BidOpeningController],
  exports: [BidOpeningAuthorizersService, BidOpeningSessionService],
})
export class BidOpeningAuthorizersModule {}
