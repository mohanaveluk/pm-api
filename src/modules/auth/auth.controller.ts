import { 
  Controller, 
  Post, 
  UseGuards, 
  Request, 
  UseInterceptors, 
  UploadedFile,
  ParseFilePipe,
  MaxFileSizeValidator,
  FileTypeValidator,
  Body,
  Put,
  Get,
  HttpException,
  HttpStatus,
  Patch,
  Delete,
  Param,
  Req,
  HttpCode,
  GoneException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { Constants } from 'src/shared/constants/constants';
import { ApiErrorDto } from 'src/shared/dto/api-error.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { maxFileSize } from 'src/shared/utils/file-validation.util';
import { Request as ExpRequest } from 'express';
import { AuthService } from './auth.service';
import { STAFF_RESET_MESSAGE, StaffPasswordService } from './staff-password.service';
import { PublicRateLimitGuard } from '../authorized-user-security/public-rate-limit.guard';
import { Public } from 'src/common/decorators/public.decorator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { UpdateProfileDto } from '../user/dto/update-profile.dto';
import { VerifyEmailDto } from '../user/dto/verify-email.dto';
import { UserResponseDto } from '../user/dto/user-response.dto';
import { ResponseDto } from 'src/common/dto/response.dto';
import { LoginDto } from './dto/login.dto';
import { ValidateOTCDto } from '../user/dto/validate-otc.dto';
import { MobileLoginDto } from './dto/mobile-login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResendEmailDto, ResendOTCDto } from '../user/dto/resend-otc.dto';
import { UpdatePasswordOldDto } from '../user/dto/update-password.dto';
import { RequestPasswordResetDto } from '../user/dto/request-password-reset.dto';
import { ResetPasswordDto } from '../user/dto/reset-password.dto';
import { User } from '../user/entity/user.entity';
import { UpdateUserDto } from '../user/dto/update-user.dto';
import { ToggleUserStatusDto } from '../user/dto/toggle-user-status.dto';
import { ForgotPasswordDto, UpdatePasswordDto, VerifyResetCodeDto } from './dto/forgot-password.dto';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly staffPasswords: StaffPasswordService,
  ) {}

  @Post('register')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OrganizationAdmin')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({ status: 201, description: 'User successfully registered' })
  //@ApiResponse({ status: 400, description: 'Bad request - validation error or email exists' })
  @ApiResponse({
    status: 401,
    description: Constants.AUTH.UN_AUTHORIZED,
    type: ApiErrorDto,
  })
  @ApiResponse({
    status: 400,
    description: Constants.SWAGGER.BAD_REQUEST,
    type: ApiErrorDto,
  })
  @ApiResponse({
    status: 406,
    description: Constants.SWAGGER.NOT_ACCEPT,
    type: ApiErrorDto,
  })
  @ApiResponse({
    status: 500,
    description: Constants.SWAGGER.INTERNAL_SERVER_ERROR,
    type: ApiErrorDto,
  })
  async register(@Body() registerDto: RegisterDto, @Req() req: ExpRequest) : Promise<ResponseDto<any>> {
    try {
      const domain = `${req.get('origin')}`; 
      const result = await this.authService.register(registerDto, domain);
      return new ResponseDto(true, 'User registered successfully', result.detail, null);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'An unexpected error occurred';
      throw new HttpException(
        new ResponseDto(false, message, null, `Failed to register user - ${message}`),
        HttpStatus.BAD_REQUEST,
      );
    }    
  }


  @Put('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Update user profile' })
  @ApiResponse({ status: 200, description: 'Profile updated successfully' })
  @ApiResponse({ status: 400, description: 'Bad request - validation error or email exists' })
  @ApiResponse({ status: 401, description: 'Unauthorized - invalid token' })
  async updateProfile(@Request() req, @Body() updateProfileDto: UpdateProfileDto) {
    return this.authService.updateProfile(req.user.uguid, updateProfileDto);
  }


  @Public()
  @Post('verify-email')
  @ApiOperation({ summary: 'Verify email address' })
  @ApiResponse({ status: 200, description: 'Email verified successfully' })
  @ApiResponse({ status: 400, description: 'Invalid or expired verification code' })
  async verifyEmail(@Body() verifyEmailDto: VerifyEmailDto): Promise<ResponseDto<any>> { 
      const result = await this.authService.verifyEmail(verifyEmailDto);
      if(result.message === 'Email already verified') {
        return new ResponseDto(true, result.message, null, null);
      }
      return new ResponseDto(true, 'Email verified successfully', result, null);
  }


  @Get()
  @ApiOperation({ summary: 'Get all users' })
  @ApiResponse({ status: 200, description: 'List of all users' })
  async getAllUsers(): Promise<ResponseDto<UserResponseDto[]>> {
    try {
      const users = await this.authService.getAllUsers();
      return new ResponseDto(true, 'Users retrieved successfully', users);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      throw new HttpException(
        new ResponseDto(false, 'Failed to retrieve categories', null, errorMessage),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }


  @Public()
  @Post('login')
  @ApiOperation({ summary: 'User login' })
  @ApiResponse({ status: 200, description: 'Login successful, returns JWT token' })
  @ApiResponse({
    status: 401,
    description: Constants.AUTH.UN_AUTHORIZED,
    type: ApiErrorDto,
  })
  @ApiResponse({
    status: 400,
    description: Constants.SWAGGER.BAD_REQUEST,
    type: ApiErrorDto,
  })
  @ApiResponse({
    status: 406,
    description: Constants.SWAGGER.NOT_ACCEPT,
    type: ApiErrorDto,
  })
  @ApiResponse({
    status: 500,
    description: Constants.SWAGGER.INTERNAL_SERVER_ERROR,
    type: ApiErrorDto,
  })
  async login(@Body() loginDto: LoginDto, @Req() req: ExpRequest) : Promise<ResponseDto<any>> {
    //return await this.authService.login(loginDto, req);
    try {
      const result = await this.authService.login(loginDto, req);
      return new ResponseDto(true, 'Login successful', result, null);
    } catch (error) {
      throw error;
      // throw new HttpException(
      //   new ResponseDto(false, error.message, null, error.message),
      //   HttpStatus.UNAUTHORIZED,
      // );
    }    
  }


  @Post('mobile/login')
  @ApiOperation({ summary: 'Login with mobile number' })
  @ApiResponse({ status: 200, description: 'OTC sent successfully' })
  @ApiResponse({ status: 400, description: 'Bad request - mobile number not registered' })
  async loginWithMobile(@Body() mobileLoginDto: MobileLoginDto) {
    return this.authService.loginWithMobile(mobileLoginDto);
  }

  @Post('mobile/validate')
  @ApiOperation({ summary: 'Validate OTC and login' })
  @ApiResponse({ status: 200, description: 'OTC validated successfully, returns JWT token' })
  @ApiResponse({ status: 400, description: 'Bad request - invalid or expired OTC' })
  async validateOTC(@Body() validateOTCDto: ValidateOTCDto) {
    return this.authService.validateOTC(validateOTCDto);
  }

  @Post('mobile/send-otc')
  @ApiOperation({ summary: 'Send OTC to mobile number' })
  @ApiResponse({ status: 200, description: 'OTC sent successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized - invalid token' })
  async sendMobileOTC(@Request() req) {
    return this.authService.sendMobileOTC(req.user.mobile);
  }


  @Post('resendotc')
  @ApiOperation({ summary: 'Send OTC to mobile number' })
  @ApiResponse({ status: 200, description: 'OTC sent successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized - invalid token' })
  async resendVerificationCode(@Body() resendOTCDto: ResendOTCDto) {
    return this.authService.resendVerificationCode(resendOTCDto);
  }

  @Post('resend-verification-mail')
  @ApiOperation({ summary: 'Send verification email' })
  @ApiResponse({ status: 200, description: 'Verification email sent successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized - invalid token' })
  async resendVerificationMail(@Body() resendEmailDto: ResendEmailDto, @Req() req: ExpRequest) {
    const domain = `${req.get('origin')}`; 
    return this.authService.resendVerificationMail(resendEmailDto, domain);
  }

  
  @Post('update-password_old')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Update user password' })
  @ApiResponse({ status: 200, description: 'Password updated successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized - invalid credentials' })
  updatePassword_old(@Request() req, @Body() updatePasswordDto: UpdatePasswordOldDto) {
    return this.authService.updatePassword_old(req.user.uguid, updatePasswordDto);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'User logout' })
  @ApiResponse({ status: 200, description: 'Logout successful' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  logout(@Request() req) {
    return this.authService.logout(req.user.id, req.user.uguid);
  }
  

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get user information' })
  @ApiResponse({ status: 200, description: 'User information retrieved successfully' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @UseInterceptors(FileInterceptor('file'))
  async userProfile(
    @Request() req: any,
  ) {
    return this.authService.getUserInfo(req.user.uguid);
  }


  @Post('profile/image')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Upload profile image' })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({ status: 200, description: 'Image uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid file type or size' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @UseInterceptors(FileInterceptor('file'))
  async uploadProfileImage(
    @Request() req,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: maxFileSize }),
          new FileTypeValidator({ fileType: /(jpg|jpeg|png)$/ }),
        ],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.authService.uploadProfileImage(req.user.uguid, file);
  }

  @Post('password-reset/request')
  @Public()
  @HttpCode(HttpStatus.OK)
  @UseGuards(PublicRateLimitGuard)
  @ApiOperation({
    summary: 'Forgot password — email a single-use reset link',
    description: 'Always answers the same way, whether or not the account exists. At most 3 links per account per hour; '
      + 'a new link cancels the previous one. Authorized bid openers use /authorized-user-security/forgot-password.',
  })
  @ApiResponse({ status: 200, description: STAFF_RESET_MESSAGE })
  @ApiResponse({ status: 429, description: 'Too many requests from this address' })
  async requestPasswordReset(@Body() requestPasswordResetDto: RequestPasswordResetDto, @Req() req: ExpRequest) {
    const r = await this.staffPasswords.requestReset(requestPasswordResetDto.email, req.ip ?? null);
    return ResponseDto.success(r, r.message);
  }

  @Post('password-reset/reset')
  @Public()
  @HttpCode(HttpStatus.OK)
  @UseGuards(PublicRateLimitGuard)
  @ApiOperation({
    summary: 'Set a new password with a reset / set-password link',
    description: 'The link works once and expires (30 minutes; 24 hours when an administrator sent it). The password must meet the '
      + 'complexity rule and differ from the last 5; every session is signed out and the user gets a confirmation email.',
  })
  @ApiResponse({ status: 200, description: 'Password reset' })
  @ApiResponse({ status: 400, description: 'Invalid / expired / used link, weak or reused password, or the confirmation does not match' })
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    const r = await this.staffPasswords.resetPassword(resetPasswordDto.token, resetPasswordDto.password, resetPasswordDto.confirmPassword);
    return ResponseDto.success(r, r.message);
  }

  // @Get('permissions')
  // @ApiBearerAuth('JWT-auth')
  // @UseGuards(JwtAuthGuard)
  // @ApiOperation({ summary: 'Get user permissions' })
  // @ApiResponse({ status: 200, description: 'Permission retrieved successfully' })
  // @ApiResponse({ status: 400, description: 'Bad request - invalid or expired token' })
  // async getUserPermissions(@Request() req): Promise<Permission[]> {
  //   return this.authService.getUserPermissions(req.user.uguid);
  // }

  // ── Retired: the emailed 6-digit code flow ──────────────────────────────
  // A 6-digit code could be guessed within its lifetime, and the token it
  // returned was reusable. Forgot password now emails a single-use link
  // (password-reset/request); these routes stay only so an old client gets a
  // clear answer.
  @Post('forgot-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  @UseGuards(PublicRateLimitGuard)
  @ApiOperation({ summary: 'Deprecated — same as password-reset/request (emails a reset link, not a code)', deprecated: true })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: ExpRequest): Promise<{ message: string }> {
    return this.staffPasswords.requestReset(dto.email, req.ip ?? null);
  }

  @Post('verify-reset-code')
  @Public()
  @ApiOperation({ summary: 'Retired — reset codes are no longer issued', deprecated: true })
  @ApiResponse({ status: 410, description: 'Use the reset link sent by email' })
  verifyResetCode(): never {
    throw new GoneException('Password reset codes are no longer used — open the reset link sent to your email.');
  }

  @Post('update-password')
  @Public()
  @ApiOperation({ summary: 'Retired — use password-reset/reset with the emailed link', deprecated: true })
  @ApiResponse({ status: 410, description: 'Use the reset link sent by email' })
  updatePassword(): never {
    throw new GoneException('Password reset codes are no longer used — open the reset link sent to your email.');
  }

  @Get("roles")
  @ApiOperation({ summary: 'Get all roles' })
  @ApiResponse({ 
    status: 200, 
    description: 'Returns all roles',
    type: [User]
  })
  @ApiResponse({ 
    status: 401, 
    description: 'Unauthorized' 
  })
  @ApiResponse({ 
    status: 500, 
    description: 'Internal server error' 
  })
  async getRoles() {
    return this.authService.findAllRoles();
  }

  
  @Get("users")
  @ApiOperation({ summary: 'Get all users' })
  @ApiResponse({ 
    status: 200, 
    description: 'Returns all users',
    type: [User]
  })
  @ApiResponse({ 
    status: 401, 
    description: 'Unauthorized' 
  })
  @ApiResponse({ 
    status: 500, 
    description: 'Internal server error' 
  })
  async getUsers() {
    return this.authService.findAllUsers();
  }

  @Put(':uguid')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SuperAdmin', 'OrganizationAdmin')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Update user details (admin)',
    description:
      'Edits any field on the account — profile details, work info, role, and the ' +
      'internal/external flag. A plain OrganizationAdmin may only edit users in their ' +
      'own organization; SuperAdmin may edit anyone. Never touches the password — use ' +
      'the forgot-password flow for that.',
  })
  @ApiResponse({
    status: 200,
    description: 'User updated successfully',
    type: User
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input'
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized'
  })
  @ApiResponse({
    status: 403,
    description: 'Not authorised to edit a user outside your own organization',
  })
  @ApiResponse({
    status: 404,
    description: 'User not found'
  })
  async updateUser(
    @Param('uguid') uguid: string,
    @Body() updateUserDto: UpdateUserDto,
    @Request() req,
  ) {
    return this.authService.updateUser(uguid, updateUserDto, {
      organizationId: req.user.organizationId, role: req.user.role,
    });
  }

  @Post(':uguid/reset-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SuperAdmin', 'OrganizationAdmin')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: "Reset a user's password (admin)",
    description:
      'For a user who has forgotten their password and asked an administrator for help. ' +
      "The current password stops working, the user's sessions end, and they are emailed a " +
      'single-use link (24 hours) to set a new password — no shared or temporary password. ' +
      "Only active, verified users in the admin's own organization (any, for SuperAdmin) can be " +
      'reset, never the caller themself, and never an authorized bid opener (they use their own reset).',
  })
  @ApiResponse({ status: 200, description: 'Password reset. emailSent is false if the notification failed.' })
  @ApiResponse({ status: 400, description: 'User is inactive/unverified, or is the caller' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Not authorised to reset a user outside your own organization' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async adminResetPassword(@Param('uguid') uguid: string, @Request() req) {
    const name = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ').trim() || 'An administrator';
    return this.staffPasswords.adminReset(uguid, {
      organizationId: req.user.organizationId, role: req.user.role, userId: req.user.userId, name,
    });
  }

  @Patch(':uguid/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SuperAdmin', 'OrganizationAdmin')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Enable or disable a user account' })
  @ApiResponse({
    status: 200,
    description: 'User status updated successfully',
    type: User
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized'
  })
  @ApiResponse({
    status: 403,
    description: 'Not authorised to change status for a user outside your own organization',
  })
  @ApiResponse({
    status: 404,
    description: 'User not found'
  })
  async toggleUserStatus(
    @Param('uguid') uguid: string,
    @Body() toggleStatusDto: ToggleUserStatusDto,
    @Request() req,
  ) {
    return this.authService.toggleStatus(uguid, toggleStatusDto.isActive, {
      organizationId: req.user.organizationId, role: req.user.role,
    });
  }

  @Delete(':uguid')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SuperAdmin', 'OrganizationAdmin')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Delete a user (soft delete)',
    description: 'Sets is_active = 0 and is_deleted = 1 and ends the user\'s sessions. The record is kept for audit history.',
  })
  @ApiResponse({ status: 200, description: 'User deleted' })
  @ApiResponse({ status: 400, description: 'You cannot delete your own account' })
  @ApiResponse({ status: 403, description: 'User belongs to another organization' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'The user is the only active Organization Admin' })
  async deleteUser(@Param('uguid') uguid: string, @Request() req) {
    return this.authService.deleteUser(uguid, {
      organizationId: req.user.organizationId, role: req.user.role, userId: req.user.userId,
    });
  }
}