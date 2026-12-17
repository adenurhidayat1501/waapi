import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { CapabilityAgnostic, CurrentApiKey, Public } from './decorators/auth.decorators';
import { ApiKey } from './entities/api-key.entity';
import { EngineFactory } from '../../engine/engine.factory';
import { BrowserSessionService } from './browser-session.service';
import {
  extractBrowserSessionCookie,
  formatSessionSetCookie,
  hashBrowserSessionToken,
  isSecureCookieRequest,
} from './browser-session.util';
import { enforcedDeniedCapabilities } from './api-key-permissions';
import { resolveClientIp } from '../../common/utils/ip';
import { BrowserSessionResponseDto } from './dto/api-key.dto';
import {
  AccountLoginDto,
  AccountRegisterDto,
  AdminCreateUserDto,
  AdminUpdateUserDto,
  BootstrapSuperAdminDto,
  ChangeOwnPasswordDto,
  PublicAccountConfigResponseDto,
  UpdatePlatformAccountSettingsDto,
} from './dto/user-account.dto';
import {
  UserAccountService,
  type AdminUserItemResponse,
  type MyAccountProfileResponse,
  type PlatformAccountSettings,
} from './user-account.service';
import type { UserAccount } from './entities/user-account.entity';

@ApiTags('accounts')
@Controller('auth/accounts')
export class UserAccountController {
  constructor(
    private readonly userAccountService: UserAccountService,
    private readonly browserSessionService: BrowserSessionService,
    private readonly engineFactory: EngineFactory,
    private readonly configService: ConfigService,
  ) {}

  private async issueAccountBrowserSession(
    req: Request,
    res: Response,
    user: UserAccount,
    apiKey: ApiKey,
  ): Promise<BrowserSessionResponseDto> {
    const priorToken = extractBrowserSessionCookie(req.headers?.cookie)?.trim();
    const replacingTokenHash = priorToken
      ? hashBrowserSessionToken(priorToken, process.env.API_KEY_PEPPER)
      : undefined;

    const { token, ttlMs } = replacingTokenHash
      ? await this.browserSessionService.createSession(apiKey, { replacingTokenHash })
      : await this.browserSessionService.createSession(apiKey);

    const trustedProxies = this.configService.get<string[]>('security.trustedProxies') ?? [];
    const secureOverride = this.configService.get<boolean | undefined>('auth.dashboardSessionCookieSecure');
    const secure = isSecureCookieRequest(req, trustedProxies, secureOverride);

    res.setHeader('Set-Cookie', formatSessionSetCookie(token, Math.floor(ttlMs / 1000), secure));
    res.setHeader('Cache-Control', 'no-store');

    if (priorToken) {
      await this.browserSessionService.revokeByToken(priorToken).catch(() => undefined);
    }

    return {
      valid: true,
      role: apiKey.role,
      engineType: this.engineFactory.getCurrentEngine(),
      scoped: true,
      deniedPermissions: enforcedDeniedCapabilities(apiKey),
      apiKeyId: apiKey.id,
      account: this.userAccountService.toSummary(user),
      canCreateSession: true,
    };
  }

  // ===========================================================================
  // Public Auth Endpoints (Config, Bootstrap Super Admin, Login, Self-Register)
  // ===========================================================================

  @Public()
  @Get('public-config')
  @ApiOperation({ summary: 'Read public multi-account login & registration state' })
  async getPublicConfig(@Res({ passthrough: true }) res: Response): Promise<PublicAccountConfigResponseDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.userAccountService.getPublicConfig();
  }

  @Public()
  @Post('bootstrap')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Initialize the first Super Admin user account using the bootstrap Admin API Key' })
  async bootstrap(
    @Body() dto: BootstrapSuperAdminDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BrowserSessionResponseDto> {
    const trustedProxies = this.configService.get<string[]>('security.trustedProxies') ?? [];
    const clientIp = resolveClientIp(req, trustedProxies);
    const { user, apiKey } = await this.userAccountService.bootstrapSuperAdmin(dto, clientIp);
    return this.issueAccountBrowserSession(req, res, user, apiKey);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in with username and password to obtain a browser session cookie' })
  async login(
    @Body() dto: AccountLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BrowserSessionResponseDto> {
    const { user, apiKey } = await this.userAccountService.loginWithPassword(dto);
    return this.issueAccountBrowserSession(req, res, user, apiKey);
  }

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Self-register a new isolated user account when public registration is enabled' })
  async register(
    @Body() dto: AccountRegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BrowserSessionResponseDto> {
    const { user, apiKey } = await this.userAccountService.registerAccount(dto);
    return this.issueAccountBrowserSession(req, res, user, apiKey);
  }

  // ===========================================================================
  // Authenticated Self-Service Endpoints (My Account & Personal API Key)
  // ===========================================================================

  @CapabilityAgnostic()
  @Get('me')
  @ApiOperation({ summary: 'Get the currently logged-in user account profile and personal API key' })
  async getMe(@CurrentApiKey() apiKey: ApiKey | undefined): Promise<MyAccountProfileResponse> {
    if (!apiKey?.ownerUserId) {
      throw new ForbiddenException('Sesi ini login menggunakan API Key sistem, bukan akun user.');
    }
    return this.userAccountService.getMyProfile(apiKey.ownerUserId);
  }

  @CapabilityAgnostic()
  @Post('me/regenerate-key')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate and return a fresh personal API key for the current user account' })
  async regenerateKey(@CurrentApiKey() apiKey: ApiKey | undefined): Promise<MyAccountProfileResponse> {
    if (!apiKey?.ownerUserId) {
      throw new ForbiddenException('Sesi ini login menggunakan API Key sistem, bukan akun user.');
    }
    return this.userAccountService.regenerateMyApiKey(apiKey.ownerUserId);
  }

  @CapabilityAgnostic()
  @Patch('me/password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change the password of the currently logged-in user account' })
  async changePassword(
    @CurrentApiKey() apiKey: ApiKey | undefined,
    @Body() dto: ChangeOwnPasswordDto,
  ): Promise<{ ok: true }> {
    if (!apiKey?.ownerUserId) {
      throw new ForbiddenException('Sesi ini login menggunakan API Key sistem, bukan akun user.');
    }
    await this.userAccountService.changeOwnPassword(apiKey.ownerUserId, dto);
    return { ok: true };
  }

  // ===========================================================================
  // Super Admin Account & Registration Management
  // ===========================================================================

  @CapabilityAgnostic()
  @Get('settings')
  @ApiOperation({ summary: 'Read platform registration settings (Super Admin only)' })
  async getSettings(@CurrentApiKey() apiKey: ApiKey | undefined): Promise<PlatformAccountSettings> {
    await this.userAccountService.assertSuperAdminActor(apiKey);
    return this.userAccountService.getPlatformSettings();
  }

  @CapabilityAgnostic()
  @Patch('settings')
  @ApiOperation({ summary: 'Update platform registration settings (Super Admin only)' })
  async updateSettings(
    @CurrentApiKey() apiKey: ApiKey | undefined,
    @Body() dto: UpdatePlatformAccountSettingsDto,
  ): Promise<PlatformAccountSettings> {
    await this.userAccountService.assertSuperAdminActor(apiKey);
    return this.userAccountService.updatePlatformSettings(dto);
  }

  @CapabilityAgnostic()
  @Get('users')
  @ApiOperation({ summary: 'List all user accounts (metadata only, Super Admin only)' })
  async listUsers(@CurrentApiKey() apiKey: ApiKey | undefined): Promise<AdminUserItemResponse[]> {
    await this.userAccountService.assertSuperAdminActor(apiKey);
    return this.userAccountService.adminListUsers();
  }

  @CapabilityAgnostic()
  @Post('users')
  @ApiOperation({ summary: 'Create a new isolated user account (Super Admin only)' })
  async createUser(
    @CurrentApiKey() apiKey: ApiKey | undefined,
    @Body() dto: AdminCreateUserDto,
  ): Promise<AdminUserItemResponse> {
    await this.userAccountService.assertSuperAdminActor(apiKey);
    return this.userAccountService.adminCreateUser(dto);
  }

  @CapabilityAgnostic()
  @Patch('users/:id')
  @ApiOperation({ summary: 'Update a user account quota, status, or password (Super Admin only)' })
  async updateUser(
    @CurrentApiKey() apiKey: ApiKey | undefined,
    @Param('id') id: string,
    @Body() dto: AdminUpdateUserDto,
  ): Promise<AdminUserItemResponse> {
    const actor = await this.userAccountService.assertSuperAdminActor(apiKey);
    return this.userAccountService.adminUpdateUser(id, dto, actor?.id);
  }

  @CapabilityAgnostic()
  @Delete('users/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a user account and clean up its sessions (Super Admin only)' })
  async deleteUser(@CurrentApiKey() apiKey: ApiKey | undefined, @Param('id') id: string): Promise<void> {
    const actor = await this.userAccountService.assertSuperAdminActor(apiKey);
    await this.userAccountService.adminDeleteUser(id, actor?.id);
  }
}
