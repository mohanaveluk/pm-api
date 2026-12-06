import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ActivateAccountDto {
  @ApiProperty({ description: 'The token from the activation link' }) @IsString() @IsNotEmpty() @MaxLength(200)
  token: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(128)
  password: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(128)
  confirmPassword: string;
}

export class ForgotPasswordDto {
  @ApiProperty() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'Enter a valid email address' }) @MaxLength(255)
  email: string;
}

export class ResetPasswordWithTokenDto extends ActivateAccountDto {}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(128)
  currentPassword: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(128)
  newPassword: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(128)
  confirmPassword: string;
}
