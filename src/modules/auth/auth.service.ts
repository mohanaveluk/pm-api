import { Injectable, UnauthorizedException, BadRequestException, NotFoundException, InternalServerErrorException, HttpException, ForbiddenException, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository, Not } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import { TokenService } from './token.service';
import { addMinutes } from 'date-fns';
import { Request } from 'express';
import { User } from '../user/entity/user.entity';
import { PasswordArchive } from '../user/entity/password-archive.entity';
import { RoleEntity } from '../user/entity/roles.entity';
import { RoleType } from '../role/enums/role-type.enum';
import { OTC } from '../user/entity/otc.entity';
import { DateService } from 'src/shared/services/date.service';
import { StorageService } from 'src/shared/services/storage.service';
import { EmailService } from 'src/shared/email/email.service';
import { CommonService } from 'src/common/common.service';
import { UserLoginHistoryService } from './user-login-history.service';
import { RegisterDto } from './dto/register.dto';
import { verifyEmailTemplate } from 'src/shared/email/templates/verify-email-template';
import { UpdateProfileDto } from '../user/dto/update-profile.dto';
import { VerifyEmailDto } from '../user/dto/verify-email.dto';
import { UserResponseDto } from '../user/dto/user-response.dto';
import { LoginDto } from './dto/login.dto';
import { UpdatePasswordOldDto } from '../user/dto/update-password.dto';
import { ValidateOTCDto } from '../user/dto/validate-otc.dto';
import { MobileLoginDto } from './dto/mobile-login.dto';
import { ResendEmailDto, ResendOTCDto } from '../user/dto/resend-otc.dto';
import { UpdateUserDto } from '../user/dto/update-user.dto';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { PasswordResetToken } from './entity/password-reset-token.entity';
import { AuthorizedUserAccount } from '../bid-opening-authorizers/entities/authorized-user-account.entity';
import { LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS } from 'src/common/security/password-policy';
import { EmailType } from 'src/shared/email/enums/email.enums';

const INVALID_CREDENTIALS = 'Email or password is incorrect.';
const LOCKED_MESSAGE = `This account is locked after repeated failed sign-ins — try again after ${LOCKOUT_MINUTES} minutes, or reset your password.`;

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(PasswordArchive)
    private passwordArchiveRepository: Repository<PasswordArchive>,
    @InjectRepository(RoleEntity)
    private rolesRepository: Repository<RoleEntity>,   
    @InjectRepository(OTC)
    private otcRepository: Repository<OTC>, 
    @InjectRepository(PasswordResetToken)
    private readonly tokenRepo: Repository<PasswordResetToken>,    

    private jwtService: JwtService,
    private dateService: DateService,
    private tokenService: TokenService,
    private storageService: StorageService,
    private cloudStorageService: CloudStorageService,
    private emailService: EmailService,
    private commonService: CommonService,
    private userLoginHistoryService: UserLoginHistoryService,
    private logger: CustomLoggerService
  ) {}

  async register(registerDto: RegisterDto, domain: string) : Promise<{ detail: any, message: string }> {
    try {

      const existingUser = await this.userRepository.findOne({
        where: { email: registerDto.email, is_email_verified: true },
      });

      if (existingUser) {
        throw new BadRequestException('Email already exist');
      }

      const unverifiedUser = await this.userRepository.findOne({
        where: { email: registerDto.email, is_email_verified: false },
      });

      let role = await this.rolesRepository.findOne({ where: { guid: registerDto.role_guid, isDeleted: false } });
      if (!role) {
        role = await this.rolesRepository.findOne({ where: { name: 'User', organizationId: registerDto.OrganizationId, isDeleted: false } })
          ?? await this.rolesRepository.findOne({ where: { name: 'user' } });
        if (!role) {
          throw new Error('Default role not found');
        }
      }
      this.assertRoleFits(role, registerDto.is_internal !== false, registerDto.OrganizationId ?? null);

      const hashedPassword = await bcrypt.hash(registerDto.password, 10);
      const verificationCode = this.generateOTC();
      //const verificationCodeExpiry = new Date(Date.now() + 30 * 60 * 1000); // 15 minutes
      const verificationCodeExpiry = await this.dateService.addMinutesToCurrentDateTimeInUTC(15); // 15 minutes from now
      // Defaults to internal (1) unless the caller explicitly marks the
      // account external — an admin creating a vendor-side login.
      const isInternal = registerDto.is_internal === false ? 0 : 1;

      if(unverifiedUser){
        // Update user properties
        Object.assign(unverifiedUser, registerDto);
        unverifiedUser.password = hashedPassword;
        unverifiedUser.updated_at = new Date();
        unverifiedUser.verification_code = verificationCode;
        unverifiedUser.verification_code_expiry = verificationCodeExpiry;
        unverifiedUser.is_email_verified = false;
        unverifiedUser.is_active = 0;
        unverifiedUser.is_internal = isInternal;
      }

      const user = unverifiedUser ? unverifiedUser : (this.userRepository.create({
        ...registerDto,
        password: hashedPassword,
        uguid: uuidv4(),
        role,
        role_id: role.guid,
        created_at: new Date(await this.dateService.getCurrentDateTime()),
        verification_code: verificationCode,
        verification_code_expiry: verificationCodeExpiry,
        is_email_verified: false,
        is_active: 0,
        is_internal: isInternal,
      }));

      const savedUser = await this.userRepository.save(user);
      const tokens = await this.tokenService.generateTokens(savedUser);

      // Send verification email
      this.logger.debug('Sending email...');
      await this.emailService.sendEmail({
        emailType: EmailType.EMAIL_VERIFICATION,
        reference: { type: 'USER', id: savedUser.id },
        organizationId: savedUser.organizationId ?? null,
        redact: [verificationCode],
        to: user.email,
        cc: process.env.CC_EMAILS?.split(',').map((s) => s.trim()).filter(Boolean),
        subject: 'Verify Your Email Address',
        html: verifyEmailTemplate(verificationCode, user.uguid, user.first_name, domain),
      });
      this.logger.debug('Email has been sent');

      //await this.userRepository.save(user);
      return { detail: savedUser, message: 'User registered successfully. Please check your email for verification code.' };
    } catch (err) {
      throw err;
    }
  }

  async updateProfile(userId: string, updateProfileDto: UpdateProfileDto) {
    try {
      const user = await this.userRepository.findOne({
        where: { id: userId },
      });

      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      // Check if email is being updated and is unique
      if (updateProfileDto.email && updateProfileDto.email !== user.email) {
        const existingUser = await this.userRepository.findOne({
          where: { email: updateProfileDto.email },
        });
        if (existingUser) {
          throw new BadRequestException('Email already exists');
        }
      }

      if(!this.commonService.isNullOrEmpty(updateProfileDto.password)){
        const hashedPassword = await bcrypt.hash(updateProfileDto.password, 10);
        updateProfileDto.password = hashedPassword;
      }

      // Update user properties
      Object.assign(user, updateProfileDto);
      user.updated_at = new Date();

      await this.userRepository.save(user);
      return { message: 'Profile updated successfully', profileImage: user.profile_image };
    } catch (error) {
      throw error;
    }
  }

  
  async verifyEmail(verifyEmailDto: VerifyEmailDto): Promise<{ message: string }> {
    const user = await this.userRepository.findOne({
      where: { uguid: verifyEmailDto.uguid }
    });

    if (!user) {
      throw new BadRequestException('Invalid verification link');
    }

    if (user.is_email_verified) {
      return { message: 'Email already verified' };
    }

    // check if the updatedat or createdAt os greater than 15 mins then return expired code message
    const referenceTime = user.verification_code_expiry;
    if (referenceTime < new Date()) {
      throw new HttpException('Verification code has expired. Please request a new verification mail.', 410);
    }

    if (!user.verification_code || 
        user.verification_code !== verifyEmailDto.code ||
        new Date() > user.verification_code_expiry) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    user.is_email_verified = true;
    user.verification_code = null;
    user.verification_code_expiry = null;
    user.is_active = 1;
    user.updated_at = user.last_active = new Date();
    await this.userRepository.save(user);

    return { message: 'Email verified successfully' };
  }

  async getAllUsers(): Promise<UserResponseDto[]> {
    const users =  await this.userRepository.find({
        where: { is_active: 1, is_email_verified: true },
    });

    let userResponses = [];
    users.forEach(user => {
      const detail = {
        uguid: user.uguid,
        firstName: user.first_name,
        lastName: user.last_name,
        email: user.email,
        mobile: user.mobile,
        dob: user.dob,
        position: user.position,
        location: user.location,
        reportTo: user.report_to,
        worksWith: user.worksWith,
        projectName: user.projectName,
        projectsWorkedOn: user.projectsWorkedOn,
        profileImage: user.profile_image
      };
      userResponses.push(detail);
    });
    return userResponses;
  }
  
  async login(loginDto: LoginDto, req: Request) {
    const user = await this.userRepository.findOne({
      where: { email: loginDto.email },
      relations: ['role', 'organization', 'projects']
    });

    // Same answer for an unknown email and a wrong password (no account enumeration).
    if (!user || user.is_deleted) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (!user.is_email_verified) {
      // Generate new verification code if needed
      if (!user.verification_code || new Date() > user.verification_code_expiry) {
        const verificationCode = this.generateOTC();
        const verificationCodeExpiry = new Date(Date.now() + 30 * 60 * 1000);

        user.verification_code = verificationCode;
        user.verification_code_expiry = verificationCodeExpiry;
        user.updated_at = new Date();
        const domain = `${req.protocol}://${req.get('host')}`;
        await this.userRepository.save(user);

        // Send verification email
        await this.emailService.sendEmail({
          emailType: EmailType.EMAIL_VERIFICATION,
          reference: { type: 'USER', id: user.id },
          organizationId: user.organizationId ?? null,
          redact: [verificationCode],
          to: user.email,
          cc: process.env.CC_EMAILS?.split(',').map((s) => s.trim()).filter(Boolean),
          subject: 'Verify Your Email Address',
          html: verifyEmailTemplate(verificationCode, user.uguid, user.first_name, domain),
        });
      }

      throw new UnauthorizedException('Please verify your email address. A verification code has been sent to your email.');
    }

    // Sign-in lockout: authorized bid openers keep theirs on authorized_user_accounts, everyone else on the user row.
    const authorizedAccount = await this.authorizedAccountOf(user.id);
    const lockedUntil = authorizedAccount ? authorizedAccount.lockedUntil : user.locked_until;
    if (lockedUntil && new Date(lockedUntil) > new Date()) {
      throw new UnauthorizedException(LOCKED_MESSAGE);
    }

    const isPasswordValid = await bcrypt.compare(loginDto.password ?? '', user.password);
    if (!isPasswordValid) {
      const locked = authorizedAccount
        ? await this.registerAuthorizedFailure(authorizedAccount)
        : await this.registerFailedSignIn(user);
      throw new UnauthorizedException(locked ? LOCKED_MESSAGE : INVALID_CREDENTIALS);
    }
    if (authorizedAccount) {
      await this.userRepository.manager.update(AuthorizedUserAccount, { id: authorizedAccount.id }, {
        failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date(),
      });
    } else if (user.failed_login_attempts || user.locked_until) {
      await this.userRepository.update({ id: user.id }, { failed_login_attempts: 0, locked_until: null });
    }

    // Account state is only revealed to someone who knows the password.
    if (user.is_active == 0 || !user.is_email_verified) {
      throw new UnauthorizedException('Oops, User is disabled or email is not verified.');
    }

    // Record login
    const loginTime = new Date();
    await this.userLoginHistoryService.recordLogin(
      user.id,
      user.uguid,
      loginTime,
      req.ip,
      req.headers['user-agent']
    );

    user.last_login = loginTime;
    user.last_active = loginTime;
    this.userRepository.save(user);
    /*const payload = { 
      sub: user.uguid, 
      email: user.email,
      firstName: user.first_name,
      lastName: user.last_name,
    };
    
    return {
      status: true,
      access_token: await this.jwtService.signAsync(payload),
      user: {
        id: user.uguid,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
      }      
   };*/
    this.logger.debug(`user: '${user.email}' Logged in successfully, generating tokens...`);
    return this.tokenService.generateTokens(user);

  }

  async updatePassword_old(userId: string, updatePasswordDto: UpdatePasswordOldDto) {
    const user = await this.userRepository.findOne({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const isCurrentPasswordValid = await bcrypt.compare(
      updatePasswordDto.currentPassword,
      user.password
    );

    if (!isCurrentPasswordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    // Archive the current password
    const passwordArchive = this.passwordArchiveRepository.create({
      password: user.password,
      userId: user.id,
      user: user
    });
    await this.passwordArchiveRepository.save(passwordArchive);

    // Update to new password
    const hashedNewPassword = await bcrypt.hash(updatePasswordDto.newPassword, 10);
    user.password = hashedNewPassword;
    await this.userRepository.save(user);

    return { message: 'Password updated successfully' };
  }

  async getUserInfo(userId: string){
    const user = await this.userRepository.findOne({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    user.password = "";
    return user;
  }

  async logout(userId: string, uguid: string) {
    await this.tokenService.revokeAllUserRefreshTokens(userId);
    await this.userLoginHistoryService.recordLogout(uguid);
    return { message: 'Logged out successfully' };
  }


  async uploadProfileImage(userId: string, file: Express.Multer.File): Promise<{ message: string; imageUrl: string }> {
    try {
      const user = await this.userRepository.findOne({
        where: { id: userId },
      });

      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      //const imageUrl = await this.storageService.uploadFile(file);
      const imageUrl = await this.cloudStorageService.uploadFile(file);
      
      user.profile_image = imageUrl;
      user.updated_at = new Date();
      await this.userRepository.save(user);

      return {
        message: 'Profile image uploaded successfully',
        imageUrl,
      };
    } catch (error) {
      throw error;
    }
  }


  

  private generateOTC(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  async sendMobileOTC(mobile: string): Promise<{ message: string }> {
    try {
      // Deactivate any existing OTCs for this mobile
      await this.otcRepository.update(
        { mobile, is_active: 1 },
        { is_active: 0 }
      );

      const code = this.generateOTC();
      const otc = this.otcRepository.create({
        mobile,
        code,
        expiry_datetime: addMinutes(new Date(), 10), // 10 minutes expiry
      });

      await this.otcRepository.save(otc);

      // TODO: Integrate with SMS service
      console.log(`OTC for ${mobile}: ${code}`);

      return { message: 'OTC sent successfully' };
    } catch (error) {
      throw error;
    }
  }

  async validateOTC(validateOTCDto: ValidateOTCDto): Promise<{ access_token?: string; message: string }> {
    try {
      const otc = await this.otcRepository.findOne({
        where: {
          mobile: validateOTCDto.mobile,
          code: validateOTCDto.code,
          is_active: 1,
        },
      });

      if (!otc) {
        throw new BadRequestException('Invalid OTC');
      }

      if (new Date() > otc.expiry_datetime) {
        throw new BadRequestException('OTC has expired');
      }

      // Deactivate the OTC
      otc.is_active = 0;
      await this.otcRepository.save(otc);

      // Find or create user
      let user = await this.userRepository.findOne({
        where: { mobile: validateOTCDto.mobile },
      });

      if (!user) {
        user = this.userRepository.create({
          mobile: validateOTCDto.mobile,
          created_at: new Date(),
        });
        await this.userRepository.save(user);
      }

      // Generate JWT token
      const payload = { sub: user.id, mobile: user.mobile };
      return {
        access_token: this.jwtService.sign(payload),
        message: 'OTC validated successfully',
      };
    } catch (error) {
      throw error;
    }
  }

  async loginWithMobile(mobileLoginDto: MobileLoginDto): Promise<{ message: string }> {
    try {
      const user = await this.userRepository.findOne({
        where: { mobile: mobileLoginDto.mobile },
      });

      if (!user) {
        throw new BadRequestException('Mobile number not registered');
      }

      return this.sendMobileOTC(mobileLoginDto.mobile);
      
    } catch (error) {
      throw error;
    }
  }

  async resendVerificationCode(resendOTCDto: ResendOTCDto): Promise<{ message: string }>{
    try {
      const user = await this.userRepository.findOne({
        where: { email: resendOTCDto.email },
      });

      if (!user) {
        // Return success even if user doesn't exist (security best practice)
        return { message: 'If your email is registered, you will receive verification code' };
      }
      const verificationCode = this.generateOTC();
      const verificationCodeExpiry = new Date(Date.now() + 15 * 60 * 1000);
      
      user.verification_code = verificationCode;
      user.verification_code_expiry = verificationCodeExpiry;
      await this.userRepository.save(user);
      
      // Send verification email
      await this.emailService.sendEmail({
        emailType: EmailType.EMAIL_VERIFICATION,
        reference: { type: 'USER', id: user.id },
        organizationId: user.organizationId ?? null,
        redact: [verificationCode],
        to: user.email,
        cc: process.env.CC_EMAILS?.split(',').map((s) => s.trim()).filter(Boolean),
        subject: 'Verify Your Email Address',
        html: verifyEmailTemplate(verificationCode, user.uguid, user.first_name, "domain"),
      });

      return { message: 'The verification code has been sent again. Please check your email for verification code' };

    } catch (error) {
      throw error;
    }
  }

  async resendVerificationMail(resendEmailDto: ResendEmailDto, domain: string): Promise<{ message: string }> {
    try {
      const user = await this.userRepository.findOne({
        where: { id: resendEmailDto.userId },
      });

      if (!user) {
        throw new BadRequestException('User not found');
      }

      const verificationCode = this.generateOTC();
      const verificationCodeExpiry = new Date(Date.now() + 30 * 60 * 1000);
      user.verification_code = verificationCode;
      user.verification_code_expiry = verificationCodeExpiry;
      user.updated_at = new Date();
      
      await this.userRepository.save(user);
      // Send verification email
      
      await this.emailService.sendEmail({
        emailType: EmailType.EMAIL_VERIFICATION,
        reference: { type: 'USER', id: user.id },
        organizationId: user.organizationId ?? null,
        redact: [verificationCode],
        to: user.email,
        cc: process.env.CC_EMAILS?.split(',').map((s) => s.trim()).filter(Boolean),
        subject: 'Verify Your Email Address',
        html: verifyEmailTemplate(verificationCode, user.uguid, user.first_name, domain),
      });
      
      return { message: 'Verification email sent successfully. Please check your email for verification code' };

    } catch (error) {
      throw error;
    }
  }

  /*async getUserPermissions(userId: string): Promise<Permission[]> {
    try {

      const userEntity = await this.userRepository.findOne({
        where: { uguid: userId },
      });

      const user = await this.userRepository.findOne({
        where: { uguid: userId },
        relations: ['groups', 'groups.permissions'] //, 'groups.permissions'
      });

      if (!user) {
        throw new NotFoundException(`User with ID ${userId} not found`);
      }

      // Collect unique permissions from all user groups
      const permissions = new Set<Permission>();
      user.groups.forEach(group => {
        group.permissions.forEach(permission => {
          permissions.add(permission);
        });
      });

      return Array.from(permissions);
    } catch (error) {
      console.log(error);
      throw error;
    }
  }*/
  
  /**
   * A user gets a role of their own kind (internal staff ↔ INTERNAL role,
   * external user ↔ EXTERNAL role) that is a system role or one of their
   * organization's roles.
   */
  private assertRoleFits(role: RoleEntity, internal: boolean, organizationId: string | null): void {
    if (role.organizationId && organizationId && role.organizationId !== organizationId) {
      throw new BadRequestException(`Role ${role.name} not found`);
    }
    const external = role.roleType === RoleType.EXTERNAL;
    if (internal && external) throw new BadRequestException(`${role.name} is a role for external users — choose an internal role`);
    if (!internal && !external) throw new BadRequestException(`${role.name} is a role for internal users — choose an external role`);
  }

  /** The external authorized (bid opener) account of a user, if it is one. */
  private async authorizedAccountOf(userId: string): Promise<AuthorizedUserAccount | null> {
    try {
      return (await this.userRepository.manager?.findOne(AuthorizedUserAccount, { where: { userId } })) ?? null;
    } catch {
      return null;
    }
  }

  /** Counts a wrong password; returns true when this one locked the account. */
  private async registerAuthorizedFailure(account: AuthorizedUserAccount): Promise<boolean> {
    const failed = (account.failedAttempts ?? 0) + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await this.userRepository.manager.update(AuthorizedUserAccount, { id: account.id }, {
      failedAttempts: lock ? 0 : failed,
      lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
    });
    return lock;
  }

  /** Same rule for staff and external user accounts (columns on the user row). */
  private async registerFailedSignIn(user: User): Promise<boolean> {
    const failed = (user.failed_login_attempts ?? 0) + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await this.userRepository.update({ id: user.id }, {
      failed_login_attempts: lock ? 0 : failed,
      locked_until: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
    });
    if (lock) this.logger.warn(`Sign-in locked for '${user.email}' for ${LOCKOUT_MINUTES} minutes after ${MAX_FAILED_ATTEMPTS} wrong passwords`);
    return lock;
  }

  //  user related apis
  /**
   * Platform roles only (public endpoint: an organization's roles come from the
   * authenticated GET /roles/options, so they never leak to other organizations).
   */
  async findAllRoles(): Promise<RoleEntity[]> {
    try {
      const roles = await this.rolesRepository.find({
        where: { organizationId: IsNull(), isDeleted: false },
        order: { name: 'ASC' }
      });
      return roles;
    } catch (error) {
      throw new InternalServerErrorException('Failed to fetch users');
    }
  }

  async findAllUsers(): Promise<User[]> {
    try {
      const users = await this.userRepository.find({
        where: { is_deleted: false },
        order: { created_at: 'DESC' },
        relations: ['role']
      });
      return users;
    } catch (error) {
      throw new InternalServerErrorException('Failed to fetch users');
    }
  }
  

  // `requestingUser` gates the edit to the caller's own organization — a plain
  // OrganizationAdmin may only edit users in their own org; SuperAdmin may
  // edit anyone. Only the JwtStrategy-derived, DB-fresh values are trusted.
  async updateUser(
    uguid: string,
    updateUserDto: UpdateUserDto,
    requestingUser: { organizationId: string | null; role: string },
  ): Promise<User> {
    try {
      const user = await this.userRepository.findOne({
        where: { uguid, is_deleted: false },
        relations: ['role'],
      });

      if (!user) {
        throw new NotFoundException(`User with ID ${uguid} not found`);
      }

      if (requestingUser.role !== 'SuperAdmin' && requestingUser.organizationId !== user.organizationId) {
        throw new ForbiddenException('Access denied to this organization');
      }

      // Validate email uniqueness if email is being updated
      if (updateUserDto.email && updateUserDto.email !== user.email) {
        const existingUser = await this.userRepository.findOne({
          where: { email: updateUserDto.email, is_deleted: false }
        });
        if (existingUser) {
          throw new BadRequestException('Email already exists');
        }
      }

      // role_guid and role_id are handled explicitly rather than via
      // Object.assign: JwtStrategy re-derives the effective role from
      // role_guid on every request, so leaving it unset here would let an
      // admin "change" a user's role in the UI while the change never
      // actually takes effect for authorization.
      const { role_guid, is_internal, ...scalarUpdates } = updateUserDto;
      Object.assign(user, scalarUpdates);

      if (role_guid !== undefined) {
        const role = await this.rolesRepository.findOne({ where: { guid: role_guid, isDeleted: false } });
        if (!role) {
          throw new BadRequestException(`Role ${role_guid} not found`);
        }
        this.assertRoleFits(role, is_internal !== undefined ? !!is_internal : user.is_internal !== 0, user.organizationId ?? null);
        user.role = role;
        user.role_id = role.guid;
        user.role_guid = role.guid;
      }

      if (is_internal !== undefined) {
        user.is_internal = is_internal ? 1 : 0;
      }

      user.updated_at = new Date();
      return await this.userRepository.save(user);
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof BadRequestException || error instanceof ForbiddenException) {
        throw error;
      }
      throw new InternalServerErrorException('Failed to update user');
    }
  }

  async toggleStatus(
    uguid: string,
    isActive: boolean,
    requestingUser: { organizationId: string | null; role: string },
  ): Promise<User> {
    try {
      const user = await this.userRepository.findOne({
        where: { uguid, is_deleted: false },
        relations: ['role']
      });

      if (!user) {
        throw new NotFoundException(`User with ID ${uguid} not found`);
      }

      if (requestingUser.role !== 'SuperAdmin' && requestingUser.organizationId !== user.organizationId) {
        throw new ForbiddenException('Access denied to this organization');
      }

      user.is_active = isActive ? 1 : 0;
      user.updated_at = new Date();
      return await this.userRepository.save(user);
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ForbiddenException) {
        throw error;
      }
      throw new InternalServerErrorException('Failed to update user status');
    }
  }

  /**
   * Soft-deletes a user: is_active = 0 and is_deleted = 1. The row stays, so
   * everything they created, reviewed or approved still shows who did it; they
   * drop out of the user list and every picker, cannot sign in, and their
   * existing sessions end. An administrator cannot delete themself, and an
   * organization always keeps at least one active Organization Admin.
   */
  async deleteUser(
    uguid: string,
    requestingUser: { organizationId: string | null; role: string; userId: string },
  ): Promise<{ message: string }> {
    const user = await this.userRepository.findOne({
      where: { uguid, is_deleted: false },
      relations: ['role'],
    });
    if (!user) throw new NotFoundException('User not found');

    if (requestingUser.role !== 'SuperAdmin' && requestingUser.organizationId !== user.organizationId) {
      throw new ForbiddenException('Access denied to this organization');
    }
    if (user.id === requestingUser.userId) {
      throw new BadRequestException('You cannot delete your own account');
    }
    if (user.role?.name === 'OrganizationAdmin' && user.organizationId) {
      const otherAdmins = await this.userRepository.count({
        where: {
          organizationId: user.organizationId,
          is_deleted: false,
          is_active: 1,
          role: { name: 'OrganizationAdmin' },
          uguid: Not(uguid),
        },
      });
      if (otherAdmins === 0) {
        throw new ConflictException('This is the only active Organization Admin. Assign another one before deleting this user.');
      }
    }

    user.is_active = 0;
    user.is_deleted = true;
    user.updated_at = new Date();
    await this.userRepository.save(user);
    // Any open session ends now rather than when its token expires.
    await this.tokenService.revokeAllUserRefreshTokens(user.id);

    return { message: `${[user.first_name, user.last_name].filter(Boolean).join(' ') || user.email} has been deleted` };
  }

}