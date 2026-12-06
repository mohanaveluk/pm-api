import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, Put, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ResponseDto } from 'src/common/dto/response.dto';
import { UserPreferencesService } from './user-preferences.service';
import { PatchUserPreferenceDto, UpdateUserPreferenceDto, UserPreferenceResponseDto } from './dto/user-preference.dto';

/** The signed-in user's own preferences (internal and external users). No route reads another user's. */
@ApiTags('User Preferences')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('user-preferences')
export class UserPreferencesController {
  constructor(private readonly service: UserPreferencesService) {}

  @Get('me')
  @ApiOperation({ summary: 'My preferences (the defaults when none are saved)' })
  @ApiResponse({ status: 200, type: UserPreferenceResponseDto })
  async get(@Request() req: any) {
    return ResponseDto.success(await this.service.get(req.user.userId));
  }

  @Put('me')
  @ApiOperation({ summary: 'Replace my preferences (approved values only)' })
  async replace(@Body() dto: UpdateUserPreferenceDto, @Request() req: any) {
    return ResponseDto.updated(await this.service.replace(req.user.userId, dto), 'Preferences saved');
  }

  @Patch('me')
  @ApiOperation({ summary: 'Change some of my preferences' })
  async patch(@Body() dto: PatchUserPreferenceDto, @Request() req: any) {
    return ResponseDto.updated(await this.service.patch(req.user.userId, dto), 'Preferences saved');
  }

  @Post('me/reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Back to the defaults' })
  async reset(@Request() req: any) {
    return ResponseDto.success(await this.service.reset(req.user.userId), 'Preferences reset to the defaults');
  }
}
