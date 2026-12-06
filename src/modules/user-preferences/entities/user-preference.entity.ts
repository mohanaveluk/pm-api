import { Column, CreateDateColumn, Entity, Index, JoinColumn, OneToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../../user/entity/user.entity';

// One row per user: how the application looks and behaves for them. A user
// with no row gets DEFAULT_PREFERENCES. Values are limited to the approved
// choices in user-preferences.constants.ts (checked by the DTO).
@Entity('user_preferences')
@Index('UQ_user_preferences_user', ['userId'], { unique: true })
export class UserPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 36 })
  userId: string;

  @OneToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ default: false }) autoSaveEnabled: boolean;
  @Column({ length: 30, default: 'default' }) navigationTheme: string;
  @Column({ length: 10, default: 'system' }) applicationTheme: string;
  @Column({ length: 10, default: 'en' }) language: string;
  @Column({ length: 12, default: 'DD/MM/YYYY' }) dateFormat: string;
  @Column({ length: 3, default: '12h' }) timeFormat: string;
  @Column({ length: 64, default: 'UTC' }) timeZone: string;
  @Column({ length: 20, default: 'dashboard' }) defaultLandingPage: string;
  @Column({ type: 'int', default: 25 }) defaultPageSize: number;
  @Column({ length: 12, default: 'comfortable' }) tableDensity: string;
  @Column({ length: 10, default: 'remember' }) sidebarBehavior: string;

  @Column({ default: true }) inAppNotifications: boolean;
  @Column({ default: true }) emailNotifications: boolean;
  @Column({ default: true }) assignmentNotifications: boolean;
  @Column({ default: true }) approvalNotifications: boolean;
  @Column({ default: true }) rfqNotifications: boolean;
  @Column({ default: true }) bidOpeningNotifications: boolean;
  @Column({ default: true }) reminderNotifications: boolean;

  @Column({ length: 8, default: 'medium' }) fontSize: string;
  @Column({ default: false }) reducedMotion: boolean;
  @Column({ default: false }) highContrast: boolean;

  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}
