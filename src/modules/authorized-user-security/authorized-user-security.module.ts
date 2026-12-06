import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailModule } from 'src/shared/email/email.module';
import { User } from '../user/entity/user.entity';
import { PasswordArchive } from '../user/entity/password-archive.entity';
import { RefreshToken } from '../user/entity/refresh-token.entity';
import { AuthorizedUserAccount } from '../bid-opening-authorizers/entities/authorized-user-account.entity';
import { BidOpeningAuthorizedUser } from '../bid-opening-authorizers/entities/bid-opening-authorized-user.entity';
import { AuthorizedUserSecurityService } from './authorized-user-security.service';
import { AuthorizedUserSecurityController } from './authorized-user-security.controller';
import { PublicRateLimitGuard } from './public-rate-limit.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([AuthorizedUserAccount, BidOpeningAuthorizedUser, User, PasswordArchive, RefreshToken]),
    EmailModule,
  ],
  providers: [AuthorizedUserSecurityService, PublicRateLimitGuard],
  controllers: [AuthorizedUserSecurityController],
})
export class AuthorizedUserSecurityModule {}
