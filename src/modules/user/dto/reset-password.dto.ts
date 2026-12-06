import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** Set a new password with the single-use link from a reset / set-password email. */
export class ResetPasswordDto {
  @ApiProperty({ description: 'The token from the emailed link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  token: string;

  @ApiProperty({
    example: 'N3w#Password!',
    description: 'At least 10 characters with an upper-case letter, a lower-case letter, a digit and a symbol (checked by the service)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;

  @ApiProperty({ example: 'N3w#Password!' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  confirmPassword: string;
}
