import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MasterCodeCounter } from 'src/common/entities/master-code-counter.entity';
import { MasterCodeService } from 'src/common/services/master-code.service';
import { RoleEntity } from '../user/entity/roles.entity';
import { User } from '../user/entity/user.entity';
import { WorkflowTrackingModule } from '../workflow-tracking/workflow-tracking.module';
import { NotificationModule } from '../notification/notification.module';
import { RoleService } from './role.service';
import { RoleController } from './role.controller';
import { RoleSeederService } from './role-seeder.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([RoleEntity, User, MasterCodeCounter]),
    // Every create / update / status change / delete is a workflow step.
    WorkflowTrackingModule,
    NotificationModule,
  ],
  providers: [MasterCodeService, RoleService, RoleSeederService],
  controllers: [RoleController],
  exports: [RoleService, RoleSeederService],
})
export class RoleModule {}
