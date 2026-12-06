import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseDto } from 'src/common/dto/response.dto';
import { AuthorizedUserSecurityService } from './authorized-user-security.service';
import { ActivateAccountDto, ChangePasswordDto, ForgotPasswordDto, ResetPasswordWithTokenDto } from './dto/authorized-user-security.dto';
import { PublicRateLimitGuard } from './public-rate-limit.guard';

/**
 * External authorized (bid opener) accounts: activation and password
 * management. The token endpoints are public (throttled) and never reveal
 * whether an email has an account; profile and change-password act only on
 * the signed-in user's own account. No password or hash is ever returned.
 */
@ApiTags('Authorized User Security')
@Controller('authorized-user-security')
export class AuthorizedUserSecurityController {
  constructor(private readonly service: AuthorizedUserSecurityService) {}

  @Get('activate')
  @UseGuards(PublicRateLimitGuard)
  @ApiOperation({ summary: 'Check an activation link before showing the set-password form' })
  @ApiQuery({ name: 'token' })
  async checkActivation(@Query('token') token: string): Promise<ResponseDto<{ valid: boolean; firstName: string | null }>> {
    return ResponseDto.success(await this.service.checkActivation(token));
  }

  @Post('activate')
  @UseGuards(PublicRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate an external authorized account by setting its first password (single-use token)' })
  @ApiResponse({ status: 400, description: 'Invalid / expired link, weak or mismatched password' })
  async activate(@Body() dto: ActivateAccountDto): Promise<ResponseDto<{ message: string }>> {
    const res = await this.service.activate(dto.token, dto.password, dto.confirmPassword);
    return ResponseDto.success(res, res.message);
  }

  @Post('forgot-password')
  @UseGuards(PublicRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email a reset link — the same answer whether or not the email has an account' })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<ResponseDto<{ message: string }>> {
    const res = await this.service.forgotPassword(dto.email);
    return ResponseDto.success(res, res.message);
  }

  @Post('reset-password')
  @UseGuards(PublicRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set a new password with a reset link (single-use, short-lived token)' })
  async resetPassword(@Body() dto: ResetPasswordWithTokenDto): Promise<ResponseDto<{ message: string }>> {
    const res = await this.service.resetPassword(dto.token, dto.password, dto.confirmPassword);
    return ResponseDto.success(res, res.message);
  }

  @Post('change-password')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change the signed-in authorized user\'s own password' })
  @ApiResponse({ status: 401, description: 'Current password incorrect' })
  @ApiResponse({ status: 403, description: 'Not an authorized bid opener account, or locked' })
  async changePassword(@Body() dto: ChangePasswordDto, @Request() req: any): Promise<ResponseDto<{ message: string }>> {
    const res = await this.service.changePassword(req.user.userId, dto.currentPassword, dto.newPassword, dto.confirmPassword);
    return ResponseDto.success(res, res.message);
  }

  @Get('profile')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'The signed-in authorized user\'s own account (no project or RFQ information)' })
  async profile(@Request() req: any) {
    return ResponseDto.success(await this.service.profile(req.user.userId));
  }
}
