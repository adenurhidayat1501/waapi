import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import { UserAccount } from './entities/user-account.entity';
import { PlatformSetting } from './entities/platform-setting.entity';
import { ApiKey, ApiKeyRole } from './entities/api-key.entity';
import { BrowserSession } from './entities/browser-session.entity';
import { AuthService } from './auth.service';
import { ActiveKeyIndex } from './active-key-index';
import { hashApiKey } from './api-key-hash';
import { EventsGateway } from '../events/events.gateway';
import { Session } from '../session/entities/session.entity';
import { SessionService } from '../session/session.service';
import {
  AccountLoginDto,
  AccountRegisterDto,
  AccountSummaryDto,
  AdminCreateUserDto,
  AdminUpdateUserDto,
  BootstrapSuperAdminDto,
  ChangeOwnPasswordDto,
  PublicAccountConfigResponseDto,
  UpdatePlatformAccountSettingsDto,
} from './dto/user-account.dto';

const scryptAsync = promisify(scryptCb);

/**
 * Valid non-empty session scope sentinel stored on an account's API key while the user owns 0 sessions.
 * Because OpenWA treats NULL/empty `allowedSessions` as "every session on the server", keeping this
 * sentinel ensures a user with 0 sessions sees 0 sessions (never everybody else's sessions or chats).
 */
export const EMPTY_ACCOUNT_SESSION_SENTINEL = '00000000-0000-0000-0000-000000000000';

const SETTING_ALLOW_REGISTRATION = 'accounts.allowRegistration';
const SETTING_DEFAULT_MAX_SESSIONS = 'accounts.defaultMaxSessions';

export interface PlatformAccountSettings {
  allowRegistration: boolean;
  defaultMaxSessions: number;
}

export interface MyAccountProfileResponse {
  account: AccountSummaryDto;
  personalApiKey: string | null;
  apiKeyPrefix: string | null;
}

export interface AdminUserItemResponse {
  id: string;
  username: string;
  displayName: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  maxSessions: number;
  usedSessions: number;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class UserAccountService {
  constructor(
    @InjectRepository(UserAccount, 'main')
    private readonly userRepository: Repository<UserAccount>,
    @InjectRepository(PlatformSetting, 'main')
    private readonly settingRepository: Repository<PlatformSetting>,
    @InjectRepository(ApiKey, 'main')
    private readonly apiKeyRepository: Repository<ApiKey>,
    @InjectRepository(BrowserSession, 'main')
    private readonly browserSessionRepository: Repository<BrowserSession>,
    private readonly authService: AuthService,
    private readonly moduleRef: ModuleRef,
    @Optional()
    @InjectDataSource('data')
    private readonly dataSource?: DataSource,
    @Optional()
    private readonly keyIndex?: ActiveKeyIndex,
  ) {}

  // ===========================================================================
  // Helpers: Password Hashing & AES-256-GCM Personal Key Vault
  // ===========================================================================

  private normalizeUsername(raw: string): string {
    return raw.trim().toLowerCase();
  }

  public cleanOwnedSessions(list: string[] | null | undefined): string[] {
    if (!list || list.length === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      const trimmed = item?.trim();
      if (trimmed && trimmed !== EMPTY_ACCOUNT_SESSION_SENTINEL && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
    return out;
  }

  private effectiveAllowedSessions(ownedSessions: string[] | null | undefined): string[] {
    const clean = this.cleanOwnedSessions(ownedSessions);
    return clean.length > 0 ? clean : [EMPTY_ACCOUNT_SESSION_SENTINEL];
  }

  private async hashPassword(plain: string): Promise<string> {
    const salt = randomBytes(16).toString('hex');
    const derived = (await scryptAsync(plain, salt, 64)) as Buffer;
    return `scrypt$${salt}$${derived.toString('hex')}`;
  }

  private async verifyPassword(plain: string, stored: string): Promise<boolean> {
    const parts = stored.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, expectedHex] = parts;
    const expected = Buffer.from(expectedHex, 'hex');
    const derived = (await scryptAsync(plain, salt, expected.length)) as Buffer;
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  }

  private vaultSecret(): Buffer {
    const seed = process.env.API_KEY_PEPPER?.trim() || 'openwa-local-account-vault-key';
    return createHash('sha256').update(`openwa:account-key-vault:${seed}`).digest();
  }

  private encryptPersonalKey(plainApiKey: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.vaultSecret(), iv);
    const encrypted = Buffer.concat([cipher.update(plainApiKey, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  private decryptPersonalKey(payload: string | null | undefined): string | null {
    if (!payload) return null;
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    try {
      const iv = Buffer.from(parts[1], 'hex');
      const tag = Buffer.from(parts[2], 'hex');
      const data = Buffer.from(parts[3], 'hex');
      const decipher = createDecipheriv('aes-256-gcm', this.vaultSecret(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  public toSummary(user: UserAccount): AccountSummaryDto {
    const owned = this.cleanOwnedSessions(user.ownedSessions);
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      isSuperAdmin: Boolean(user.isSuperAdmin),
      maxSessions: user.maxSessions,
      usedSessions: owned.length,
    };
  }

  // ===========================================================================
  // Platform Settings (Self-Registration Toggle & Default Quota)
  // ===========================================================================

  async getPlatformSettings(): Promise<PlatformAccountSettings> {
    const rows = await this.settingRepository.find();
    const map = new Map(rows.map(r => [r.key, r.valueJson]));
    let allowRegistration = true;
    let defaultMaxSessions = 3;

    if (map.has(SETTING_ALLOW_REGISTRATION)) {
      try {
        allowRegistration = Boolean(JSON.parse(map.get(SETTING_ALLOW_REGISTRATION)!));
      } catch {
        allowRegistration = true;
      }
    }
    if (map.has(SETTING_DEFAULT_MAX_SESSIONS)) {
      try {
        const parsed = Number(JSON.parse(map.get(SETTING_DEFAULT_MAX_SESSIONS)!));
        if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 500) {
          defaultMaxSessions = parsed;
        }
      } catch {
        defaultMaxSessions = 3;
      }
    }
    return { allowRegistration, defaultMaxSessions };
  }

  async updatePlatformSettings(dto: UpdatePlatformAccountSettingsDto): Promise<PlatformAccountSettings> {
    if (dto.allowRegistration !== undefined) {
      await this.settingRepository.save(
        this.settingRepository.create({
          key: SETTING_ALLOW_REGISTRATION,
          valueJson: JSON.stringify(Boolean(dto.allowRegistration)),
        }),
      );
    }
    if (dto.defaultMaxSessions !== undefined) {
      await this.settingRepository.save(
        this.settingRepository.create({
          key: SETTING_DEFAULT_MAX_SESSIONS,
          valueJson: JSON.stringify(dto.defaultMaxSessions),
        }),
      );
    }
    return this.getPlatformSettings();
  }

  async getPublicConfig(): Promise<PublicAccountConfigResponseDto> {
    const count = await this.userRepository.count();
    const settings = await this.getPlatformSettings();
    return {
      hasAnyAccount: count > 0,
      allowRegistration: settings.allowRegistration,
    };
  }

  // ===========================================================================
  // Backing API Key Provisioning & Session Scope Synchronization
  // ===========================================================================

  private async mintPersonalApiKeyForUser(
    user: UserAccount,
    ownedSessions: string[],
  ): Promise<{ apiKeyEntity: ApiKey; plainKey: string }> {
    const plainKey = `owa_k1_${randomBytes(32).toString('hex')}`;
    const keyHash = hashApiKey(plainKey, process.env.API_KEY_PEPPER);
    const keyPrefix = plainKey.slice(0, 12);
    const entity = this.apiKeyRepository.create({
      name: `Account @${user.username}`,
      keyHash,
      keyPrefix,
      role: user.isSuperAdmin ? ApiKeyRole.ADMIN : ApiKeyRole.OPERATOR,
      allowedIps: null,
      allowedSessions: this.effectiveAllowedSessions(ownedSessions),
      allowedChats: null,
      deniedPermissions: null,
      ownerUserId: user.id,
      isActive: user.isActive,
      expiresAt: null,
    });
    const savedKey = await this.apiKeyRepository.save(entity);
    this.keyIndex?.refreshSoon();
    return { apiKeyEntity: savedKey, plainKey };
  }

  private async syncUserKeysScope(user: UserAccount, evictSockets = false): Promise<void> {
    const keys = await this.apiKeyRepository.find({ where: { ownerUserId: user.id } });
    const nextScope = this.effectiveAllowedSessions(user.ownedSessions);
    const nextRole = user.isSuperAdmin ? ApiKeyRole.ADMIN : ApiKeyRole.OPERATOR;
    for (const k of keys) {
      k.allowedSessions = nextScope;
      k.role = nextRole;
      k.isActive = user.isActive;
      await this.apiKeyRepository.save(k);
      if (evictSockets || !user.isActive) {
        this.evictKeySockets(k.id, user.isActive ? 'authorization_changed' : 'revoked');
      }
    }
    this.keyIndex?.refreshSoon();
  }

  private evictKeySockets(keyId: string, reason: 'authorization_changed' | 'revoked' | 'deleted'): void {
    try {
      const gateway = this.moduleRef.get(EventsGateway, { strict: false });
      gateway?.evictApiKey(keyId, reason);
    } catch {
      // Gateway may not be initialized in unit contexts.
    }
  }

  // ===========================================================================
  // Bootstrap, Login, Register, & Account Lookup
  // ===========================================================================

  async findAccountForApiKey(apiKey: ApiKey | undefined): Promise<UserAccount | null> {
    if (!apiKey?.ownerUserId) return null;
    return this.userRepository.findOne({ where: { id: apiKey.ownerUserId } });
  }

  async bootstrapSuperAdmin(
    dto: BootstrapSuperAdminDto,
    clientIp?: string,
  ): Promise<{ user: UserAccount; apiKey: ApiKey }> {
    const existingCount = await this.userRepository.count();
    if (existingCount > 0) {
      throw new ConflictException('Akun Super Admin sudah dibuat sebelumnya. Silakan login menggunakan username & password.');
    }

    // Verify caller holds a valid ADMIN API key (e.g. from `openwa key`)
    const verifiedKey = await this.authService.validateApiKey(dto.adminApiKey.trim(), clientIp);
    if (verifiedKey.role !== ApiKeyRole.ADMIN || verifiedKey.ownerUserId) {
      throw new ForbiddenException('Hanya Master Admin API Key yang dapat membuat Super Admin pertama.');
    }

    const username = this.normalizeUsername(dto.username);
    const displayName = dto.displayName?.trim() || dto.username.trim();
    const passwordHash = await this.hashPassword(dto.password);

    // Adopt any existing WhatsApp sessions currently on the server into Super Admin's workspace
    let existingSessionIds: string[] = [];
    if (this.dataSource?.isInitialized) {
      try {
        const rows = await this.dataSource.getRepository(Session).find({ select: { id: true } });
        existingSessionIds = rows.map(r => r.id);
      } catch {
        existingSessionIds = [];
      }
    }

    const user = this.userRepository.create({
      username,
      displayName,
      passwordHash,
      isSuperAdmin: true,
      isActive: true,
      maxSessions: 0, // Unlimited for Super Admin
      ownedSessions: existingSessionIds.length > 0 ? existingSessionIds : null,
      primaryApiKeyId: null,
      encryptedApiKey: null,
    });
    const savedUser = await this.userRepository.save(user);

    const { apiKeyEntity, plainKey } = await this.mintPersonalApiKeyForUser(savedUser, existingSessionIds);
    savedUser.primaryApiKeyId = apiKeyEntity.id;
    savedUser.encryptedApiKey = this.encryptPersonalKey(plainKey);
    await this.userRepository.save(savedUser);

    return { user: savedUser, apiKey: apiKeyEntity };
  }

  async loginWithPassword(dto: AccountLoginDto): Promise<{ user: UserAccount; apiKey: ApiKey }> {
    const username = this.normalizeUsername(dto.username);
    const user = await this.userRepository.findOne({ where: { username } });
    if (!user) {
      throw new UnauthorizedException('Username atau password salah.');
    }
    const ok = await this.verifyPassword(dto.password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Username atau password salah.');
    }
    if (!user.isActive) {
      throw new ForbiddenException('Akun Anda sedang dinonaktifkan oleh Administrator.');
    }

    let apiKey = user.primaryApiKeyId
      ? await this.apiKeyRepository.findOne({ where: { id: user.primaryApiKeyId } })
      : null;

    if (!apiKey || !apiKey.isActive) {
      const owned = this.cleanOwnedSessions(user.ownedSessions);
      const minted = await this.mintPersonalApiKeyForUser(user, owned);
      user.primaryApiKeyId = minted.apiKeyEntity.id;
      user.encryptedApiKey = this.encryptPersonalKey(minted.plainKey);
      await this.userRepository.save(user);
      apiKey = minted.apiKeyEntity;
    }

    return { user, apiKey };
  }

  async registerAccount(dto: AccountRegisterDto): Promise<{ user: UserAccount; apiKey: ApiKey }> {
    const totalCount = await this.userRepository.count();
    if (totalCount === 0) {
      throw new ForbiddenException('Server belum diinisialisasi oleh Super Admin. Setup Super Admin terlebih dahulu.');
    }

    const settings = await this.getPlatformSettings();
    if (!settings.allowRegistration) {
      throw new ForbiddenException('Pendaftaran akun mandiri sedang ditutup oleh Administrator.');
    }

    const username = this.normalizeUsername(dto.username);
    const duplicate = await this.userRepository.findOne({ where: { username } });
    if (duplicate) {
      throw new ConflictException(`Username '${username}' sudah digunakan. Pilih username lain.`);
    }

    const displayName = dto.displayName?.trim() || dto.username.trim();
    const passwordHash = await this.hashPassword(dto.password);

    const user = this.userRepository.create({
      username,
      displayName,
      passwordHash,
      isSuperAdmin: false,
      isActive: true,
      maxSessions: settings.defaultMaxSessions,
      ownedSessions: null,
      primaryApiKeyId: null,
      encryptedApiKey: null,
    });
    const savedUser = await this.userRepository.save(user);

    const { apiKeyEntity, plainKey } = await this.mintPersonalApiKeyForUser(savedUser, []);
    savedUser.primaryApiKeyId = apiKeyEntity.id;
    savedUser.encryptedApiKey = this.encryptPersonalKey(plainKey);
    await this.userRepository.save(savedUser);

    return { user: savedUser, apiKey: apiKeyEntity };
  }

  // ===========================================================================
  // Self-Service Account & Personal API Key Operations
  // ===========================================================================

  async getMyProfile(userId: string): Promise<MyAccountProfileResponse> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Akun tidak ditemukan.');

    let keyEntity = user.primaryApiKeyId
      ? await this.apiKeyRepository.findOne({ where: { id: user.primaryApiKeyId } })
      : null;

    if (!keyEntity) {
      const minted = await this.mintPersonalApiKeyForUser(user, this.cleanOwnedSessions(user.ownedSessions));
      user.primaryApiKeyId = minted.apiKeyEntity.id;
      user.encryptedApiKey = this.encryptPersonalKey(minted.plainKey);
      await this.userRepository.save(user);
      keyEntity = minted.apiKeyEntity;
    }

    return {
      account: this.toSummary(user),
      personalApiKey: this.decryptPersonalKey(user.encryptedApiKey),
      apiKeyPrefix: keyEntity.keyPrefix,
    };
  }

  async regenerateMyApiKey(userId: string): Promise<MyAccountProfileResponse> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Akun tidak ditemukan.');

    const plainKey = `owa_k1_${randomBytes(32).toString('hex')}`;
    const keyHash = hashApiKey(plainKey, process.env.API_KEY_PEPPER);
    const keyPrefix = plainKey.slice(0, 12);

    let keyEntity = user.primaryApiKeyId
      ? await this.apiKeyRepository.findOne({ where: { id: user.primaryApiKeyId } })
      : null;

    if (keyEntity) {
      keyEntity.keyHash = keyHash;
      keyEntity.keyPrefix = keyPrefix;
      keyEntity.isActive = true;
      keyEntity.allowedSessions = this.effectiveAllowedSessions(user.ownedSessions);
      await this.apiKeyRepository.save(keyEntity);
    } else {
      const minted = await this.mintPersonalApiKeyForUser(user, this.cleanOwnedSessions(user.ownedSessions));
      keyEntity = minted.apiKeyEntity;
      user.primaryApiKeyId = keyEntity.id;
      user.encryptedApiKey = this.encryptPersonalKey(minted.plainKey);
      await this.userRepository.save(user);
      return {
        account: this.toSummary(user),
        personalApiKey: minted.plainKey,
        apiKeyPrefix: keyEntity.keyPrefix,
      };
    }

    user.encryptedApiKey = this.encryptPersonalKey(plainKey);
    await this.userRepository.save(user);
    this.keyIndex?.invalidate({ reason: 'api_key' });

    return {
      account: this.toSummary(user),
      personalApiKey: plainKey,
      apiKeyPrefix: keyPrefix,
    };
  }

  async changeOwnPassword(userId: string, dto: ChangeOwnPasswordDto): Promise<void> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Akun tidak ditemukan.');

    const valid = await this.verifyPassword(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new BadRequestException('Password saat ini tidak sesuai.');
    }
    user.passwordHash = await this.hashPassword(dto.newPassword);
    await this.userRepository.save(user);
  }

  // ===========================================================================
  // Per-Account Session Quota, Name Isolation, & Ownership Attachment
  // ===========================================================================

  async prepareSessionCreateForAccount(ownerUserId: string, requestedName: string): Promise<string> {
    const user = await this.userRepository.findOne({ where: { id: ownerUserId } });
    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif.');
    }

    const owned = this.cleanOwnedSessions(user.ownedSessions);
    if (user.maxSessions > 0 && owned.length >= user.maxSessions) {
      throw new ForbiddenException(
        `Kuota nomor WhatsApp akun Anda sudah penuh (${owned.length}/${user.maxSessions} session).`,
      );
    }

    // Disambiguate session name transparently if another user already took the same global name
    if (this.dataSource?.isInitialized) {
      const sessionRepo = this.dataSource.getRepository(Session);
      const conflict = await sessionRepo.findOne({ where: { name: requestedName }, select: { id: true, name: true } });
      if (conflict && !owned.includes(conflict.id)) {
        const prefix = user.username.replace(/[^a-zA-Z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'user';
        let candidate = `${prefix}-${requestedName}`.slice(0, 50).replace(/-+$/g, '');
        if (candidate.length < 3) candidate = `${candidate}-wa`;
        const secondConflict = await sessionRepo.findOne({ where: { name: candidate }, select: { id: true } });
        if (secondConflict && !owned.includes(secondConflict.id)) {
          const suffix = randomBytes(2).toString('hex');
          candidate = `${candidate.slice(0, 45)}-${suffix}`;
        }
        return candidate;
      }
    }
    return requestedName;
  }

  async attachOwnedSession(ownerUserId: string, sessionId: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { id: ownerUserId } });
    if (!user) return;
    const owned = this.cleanOwnedSessions(user.ownedSessions);
    if (!owned.includes(sessionId)) {
      owned.push(sessionId);
      user.ownedSessions = owned;
      await this.userRepository.save(user);
    }
    await this.syncUserKeysScope(user, false);
  }

  async detachOwnedSession(sessionId: string): Promise<void> {
    const users = await this.userRepository.find();
    for (const user of users) {
      const owned = this.cleanOwnedSessions(user.ownedSessions);
      if (owned.includes(sessionId)) {
        const remaining = owned.filter(id => id !== sessionId);
        user.ownedSessions = remaining.length > 0 ? remaining : null;
        await this.userRepository.save(user);
        await this.syncUserKeysScope(user, true);
      }
    }
  }

  // ===========================================================================
  // Super Admin User Management (Metadata Only — Never Exposes Chats!)
  // ===========================================================================

  async assertSuperAdminActor(apiKey: ApiKey | undefined): Promise<UserAccount | null> {
    if (!apiKey || apiKey.role !== ApiKeyRole.ADMIN) {
      throw new ForbiddenException('Hanya Super Admin yang dapat mengelola akun user.');
    }
    if (apiKey.ownerUserId) {
      const user = await this.userRepository.findOne({ where: { id: apiKey.ownerUserId } });
      if (!user || !user.isActive || !user.isSuperAdmin) {
        throw new ForbiddenException('Hanya Super Admin yang dapat mengelola akun user.');
      }
      return user;
    }
    // Unscoped bootstrap master key (`openwa key`) is also permitted
    if ((apiKey.allowedSessions?.length ?? 0) > 0) {
      throw new ForbiddenException('API key terbatas tidak diizinkan mengelola akun user.');
    }
    return null;
  }

  async adminListUsers(): Promise<AdminUserItemResponse[]> {
    const users = await this.userRepository.find({ order: { createdAt: 'ASC' } });
    return users.map(u => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      isSuperAdmin: Boolean(u.isSuperAdmin),
      isActive: Boolean(u.isActive),
      maxSessions: u.maxSessions,
      usedSessions: this.cleanOwnedSessions(u.ownedSessions).length,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    }));
  }

  async adminCreateUser(dto: AdminCreateUserDto): Promise<AdminUserItemResponse> {
    const username = this.normalizeUsername(dto.username);
    const exists = await this.userRepository.findOne({ where: { username } });
    if (exists) {
      throw new ConflictException(`Username '${username}' sudah terdaftar.`);
    }

    const settings = await this.getPlatformSettings();
    const isSuperAdmin = Boolean(dto.isSuperAdmin);
    const maxSessions = dto.maxSessions !== undefined ? dto.maxSessions : isSuperAdmin ? 0 : settings.defaultMaxSessions;

    const user = this.userRepository.create({
      username,
      displayName: dto.displayName?.trim() || dto.username.trim(),
      passwordHash: await this.hashPassword(dto.password),
      isSuperAdmin,
      isActive: true,
      maxSessions,
      ownedSessions: null,
      primaryApiKeyId: null,
      encryptedApiKey: null,
    });
    const saved = await this.userRepository.save(user);
    const minted = await this.mintPersonalApiKeyForUser(saved, []);
    saved.primaryApiKeyId = minted.apiKeyEntity.id;
    saved.encryptedApiKey = this.encryptPersonalKey(minted.plainKey);
    await this.userRepository.save(saved);

    return {
      id: saved.id,
      username: saved.username,
      displayName: saved.displayName,
      isSuperAdmin: Boolean(saved.isSuperAdmin),
      isActive: Boolean(saved.isActive),
      maxSessions: saved.maxSessions,
      usedSessions: 0,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };
  }

  async adminUpdateUser(id: string, dto: AdminUpdateUserDto, actorUserId?: string): Promise<AdminUserItemResponse> {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Akun user tidak ditemukan.');

    if (actorUserId && user.id === actorUserId) {
      if (dto.isActive === false) {
        throw new BadRequestException('Anda tidak dapat menonaktifkan akun Super Admin Anda sendiri.');
      }
      if (dto.isSuperAdmin === false) {
        throw new BadRequestException('Anda tidak dapat mencabut hak Super Admin akun Anda sendiri.');
      }
    }

    if ((dto.isActive === false || dto.isSuperAdmin === false) && user.isSuperAdmin && user.isActive) {
      const activeSuperAdmins = await this.userRepository.count({
        where: { isSuperAdmin: true, isActive: true },
      });
      if (activeSuperAdmins <= 1) {
        throw new BadRequestException('Harus tetap ada minimal 1 akun Super Admin yang aktif.');
      }
    }

    if (dto.displayName !== undefined) user.displayName = dto.displayName.trim();
    if (dto.password !== undefined) user.passwordHash = await this.hashPassword(dto.password);
    if (dto.maxSessions !== undefined) user.maxSessions = dto.maxSessions;
    if (dto.isActive !== undefined) user.isActive = dto.isActive;
    if (dto.isSuperAdmin !== undefined) user.isSuperAdmin = dto.isSuperAdmin;

    const saved = await this.userRepository.save(user);
    await this.syncUserKeysScope(saved, dto.isActive === false || dto.isSuperAdmin !== undefined);

    if (!saved.isActive) {
      const keys = await this.apiKeyRepository.find({ where: { ownerUserId: saved.id } });
      for (const k of keys) {
        await this.browserSessionRepository.update({ apiKeyId: k.id }, { revokedAt: new Date() });
      }
      this.keyIndex?.invalidate({ reason: 'browser_session' });
    }

    return {
      id: saved.id,
      username: saved.username,
      displayName: saved.displayName,
      isSuperAdmin: Boolean(saved.isSuperAdmin),
      isActive: Boolean(saved.isActive),
      maxSessions: saved.maxSessions,
      usedSessions: this.cleanOwnedSessions(saved.ownedSessions).length,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };
  }

  async adminDeleteUser(id: string, actorUserId?: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Akun user tidak ditemukan.');

    if (actorUserId && user.id === actorUserId) {
      throw new BadRequestException('Anda tidak dapat menghapus akun Anda sendiri yang sedang login.');
    }

    if (user.isSuperAdmin && user.isActive) {
      const activeSuperAdmins = await this.userRepository.count({
        where: { isSuperAdmin: true, isActive: true },
      });
      if (activeSuperAdmins <= 1) {
        throw new BadRequestException('Tidak dapat menghapus satu-satunya Super Admin yang aktif.');
      }
    }

    // Stop & delete all WhatsApp sessions owned by this user account
    const owned = this.cleanOwnedSessions(user.ownedSessions);
    if (owned.length > 0) {
      try {
        const sessionService = this.moduleRef.get(SessionService, { strict: false });
        for (const sid of owned) {
          await sessionService?.delete(sid).catch(() => undefined);
        }
      } catch {
        // Ignore if SessionService is unavailable
      }
    }

    // Revoke browser sessions & delete personal API keys
    const keys = await this.apiKeyRepository.find({ where: { ownerUserId: user.id } });
    for (const k of keys) {
      await this.browserSessionRepository.delete({ apiKeyId: k.id });
      this.evictKeySockets(k.id, 'deleted');
      await this.apiKeyRepository.delete({ id: k.id });
    }
    await this.userRepository.delete({ id: user.id });
    this.keyIndex?.invalidate({ reason: 'api_key' });
  }
}
