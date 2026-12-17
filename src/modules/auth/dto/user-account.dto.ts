import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ToStrictString } from '../../../common/utils/strict-boolean';

export class AccountSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  username!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty()
  isSuperAdmin!: boolean;

  @ApiProperty({ description: 'Maximum WhatsApp sessions allowed (0 = unlimited).' })
  maxSessions!: number;

  @ApiProperty({ description: 'Current number of owned WhatsApp sessions.' })
  usedSessions!: number;
}

export class PublicAccountConfigResponseDto {
  @ApiProperty({ description: 'Whether at least one user account has been set up.' })
  hasAnyAccount!: boolean;

  @ApiProperty({ description: 'Whether public self-registration is enabled.' })
  allowRegistration!: boolean;
}

export class BootstrapSuperAdminDto {
  @ApiProperty({ description: 'Existing bootstrap/master Admin API Key (from `openwa key`).' })
  @ToStrictString()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  adminApiKey!: string;

  @ApiProperty({ example: 'admin' })
  @ToStrictString()
  @IsString()
  @MinLength(3)
  @MaxLength(40)
  @Matches(/^[a-zA-Z0-9_.-]+$/, {
    message: 'Username hanya boleh berisi huruf, angka, titik, garis bawah (_), atau strip (-)',
  })
  username!: string;

  @ApiPropertyOptional({ example: 'Administrator' })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName?: string;

  @ApiProperty({ minLength: 6 })
  @ToStrictString()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password!: string;
}

export class AccountLoginDto {
  @ApiProperty({ example: 'budi' })
  @ToStrictString()
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  username!: string;

  @ApiProperty()
  @ToStrictString()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class AccountRegisterDto {
  @ApiProperty({ example: 'budi' })
  @ToStrictString()
  @IsString()
  @MinLength(3)
  @MaxLength(40)
  @Matches(/^[a-zA-Z0-9_.-]+$/, {
    message: 'Username hanya boleh berisi huruf, angka, titik, garis bawah (_), atau strip (-)',
  })
  username!: string;

  @ApiPropertyOptional({ example: 'Budi Santoso' })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName?: string;

  @ApiProperty({ minLength: 6 })
  @ToStrictString()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password!: string;
}

export class ChangeOwnPasswordDto {
  @ApiProperty()
  @ToStrictString()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword!: string;

  @ApiProperty({ minLength: 6 })
  @ToStrictString()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  newPassword!: string;
}

export class AdminCreateUserDto {
  @ApiProperty({ example: 'guru01' })
  @ToStrictString()
  @IsString()
  @MinLength(3)
  @MaxLength(40)
  @Matches(/^[a-zA-Z0-9_.-]+$/, {
    message: 'Username hanya boleh berisi huruf, angka, titik, garis bawah (_), atau strip (-)',
  })
  username!: string;

  @ApiPropertyOptional({ example: 'Operator Absensi' })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName?: string;

  @ApiProperty({ minLength: 6 })
  @ToStrictString()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password!: string;

  @ApiPropertyOptional({ default: 3, minimum: 0, maximum: 500 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  maxSessions?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isSuperAdmin?: boolean;
}

export class AdminUpdateUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName?: string;

  @ApiPropertyOptional({ minLength: 6 })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 500 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  maxSessions?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isSuperAdmin?: boolean;
}

export class UpdatePlatformAccountSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowRegistration?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 500 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  defaultMaxSessions?: number;
}
