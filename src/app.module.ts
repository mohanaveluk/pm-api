import { UserService } from './modules/user/user.service';
import { UserController } from './modules/user/user.controller';
import { Module } from '@nestjs/common';
import { APP_GUARD, APP_FILTER } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { adminConfig, getDatabaseConfig, googleCloudConfig, jwtConfig, smtpConfig } from './config/configuration';
import { TypeOrmModule } from '@nestjs/typeorm';
import { typeOrmConfig } from './config/typeorm.config';
import { AuditModule } from './modules/audit/audit.module';
import { CommonModule } from './common/common.module';
import { UserModule } from './modules/user/user.module';
import { AuthModule } from './modules/auth/auth.module';
import { ContactModule } from './modules/contact/contact.module';
import { ChatModule } from './modules/chat/chat.module';
import { BlogModule } from './modules/blog/blog.module';
import { CountryModule } from './modules/country/country.module';
import { OrganizationModule } from './modules/organization/organization.module';
import { SubscriptionPlanModule } from './modules/subscription-plan/subscription-plan.module';
import { OrganizationSubscriptionModule } from './modules/organization-subscription/organization-subscription.module';
import { PaymentModule } from './modules/payment/payment.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { DepartmentModule } from './modules/department/department.module';
import { RoleModule } from './modules/role/role.module';
import { BidOpeningAuthorizersModule } from './modules/bid-opening-authorizers/bid-opening-authorizers.module';
import { RfqAccessAuditModule } from './modules/rfq-access-audit/rfq-access-audit.module';
import { ProjectContextModule } from './modules/project-context/project-context.module';
import { AuthorizedUserSecurityModule } from './modules/authorized-user-security/authorized-user-security.module';
import { UserPreferencesModule } from './modules/user-preferences/user-preferences.module';
import { DisciplineModule } from './modules/discipline/discipline.module';
import { DepartmentDisciplineModule } from './modules/department-discipline/department-discipline.module';
import { UserProjectMappingModule } from './modules/user-project-mapping/user-project-mapping.module';
import { ActivityModule } from './modules/activity/activity.module';
import { ServiceGroupModule } from './modules/service-group/service-group.module';
import { ServiceGroupUserModule } from './modules/service-group-user/service-group-user.module';
import { MaterialCategoryModule } from './modules/material-category/material-category.module';
import { IndustryCategoryModule } from './modules/industry-category/industry-category.module';
import { VendorModule } from './modules/vendor/vendor.module';
import { VendorTypeModule } from './modules/vendor-type/vendor-type.module';
import { ProjectTypeModule } from './modules/project-type/project-type.module';
import { WbsCostCodeModule } from './modules/wbs-cost-code/wbs-cost-code.module';
import { ClientTypeModule } from './modules/client-type/client-type.module';
import { ClientModule } from './modules/client/client.module';
import { ProjectModule } from './modules/project/project.module';
import { MaterialRequisitionModule } from './modules/material-requisition/material-requisition.module';
import { RfqModule } from './modules/request-for-quotation/rfq.module';
import { WorkflowTrackingModule } from './modules/workflow-tracking/workflow-tracking.module';
import { NotificationModule } from './modules/notification/notification.module';
import { MaterialGroupModule } from './modules/material-group/material-group.module';
import { UnitOfMeasurementModule } from './modules/unit-of-measurement/unit-of-measurement.module';
import { MaterialModule } from './modules/material/material.module';
import { SubscriptionEnforcementGuard } from './common/guards/subscription-enforcement.guard';
import { OrganizationSubscription } from './modules/organization-subscription/entity/organization-subscription.entity';
import { User } from './modules/user/entity/user.entity';


@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: `.env.${process.env.NODE_ENV || 'development'}`,
      load: [getDatabaseConfig, jwtConfig, adminConfig, googleCloudConfig, smtpConfig],
      isGlobal: true,
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: typeOrmConfig,
    }),
    TypeOrmModule.forFeature([OrganizationSubscription, User]),
    CommonModule,
    AuthModule,
    AuditModule,
    UserModule,
    ContactModule,
    ChatModule,
    BlogModule,
    CountryModule,
    OrganizationModule,
    SubscriptionPlanModule,
    OrganizationSubscriptionModule,
    PaymentModule,
    DashboardModule,
    DepartmentModule,
    RoleModule,
    BidOpeningAuthorizersModule,
    RfqAccessAuditModule,
    ProjectContextModule,
    AuthorizedUserSecurityModule,
    UserPreferencesModule,
    DisciplineModule,
    DepartmentDisciplineModule,
    UserProjectMappingModule,
    ActivityModule,
    ServiceGroupModule,
    ServiceGroupUserModule,
    MaterialCategoryModule,
    IndustryCategoryModule,
    VendorModule,
    VendorTypeModule,
    ProjectTypeModule,
    WbsCostCodeModule,
    ClientTypeModule,
    ClientModule,
    ProjectModule,
    MaterialRequisitionModule,
    RfqModule,
    WorkflowTrackingModule,
    NotificationModule,
    MaterialGroupModule,
    UnitOfMeasurementModule,
    MaterialModule,
  ],
  controllers: [
    UserController,
    AppController,
  ],
  providers: [
    UserService,
    AppService,
    {
      provide: APP_GUARD,
      useClass: SubscriptionEnforcementGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
  ],
})
export class AppModule {}
