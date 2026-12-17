import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, Languages, KeyRound, UserPlus, LogIn, ShieldCheck } from 'lucide-react';
import { GithubIcon } from '../components/GithubIcon';
import { CustomSelect } from '../components/CustomSelect';
import { languageOptions, resolveSupportedLanguage, type SupportedLanguage } from '../i18n';
import { accountApi, authApi } from '../services/api';
import { normalizeDeniedPermissions } from '../utils/authLifecycle';
import type { AccountSummary } from '../types/role';
import './Login.css';

export interface LoginSessionResult {
  role?: string;
  engineType?: string;
  scoped?: boolean;
  apiKeyId?: string;
  deniedPermissions?: string[];
  account?: AccountSummary | null;
}

interface LoginProps {
  onLogin: (session: LoginSessionResult) => void;
  notice?: string;
}

type AuthMode = 'account_login' | 'account_register' | 'bootstrap_admin' | 'api_key';

export function Login({ onLogin, notice }: LoginProps) {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useState<AuthMode>('account_login');
  const [hasAnyAccount, setHasAnyAccount] = useState<boolean>(true);
  const [allowRegistration, setAllowRegistration] = useState<boolean>(false);
  const [loadingConfig, setLoadingConfig] = useState<boolean>(true);

  // Form states
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const currentLang = resolveSupportedLanguage(i18n.resolvedLanguage || i18n.language);

  useEffect(() => {
    let active = true;
    accountApi
      .getPublicConfig()
      .then(cfg => {
        if (!active) return;
        setHasAnyAccount(cfg.hasAnyAccount);
        setAllowRegistration(cfg.allowRegistration);
        if (!cfg.hasAnyAccount) {
          setMode('bootstrap_admin');
        } else {
          setMode('account_login');
        }
      })
      .catch(() => {
        if (!active) return;
        setMode('account_login');
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const changeLanguage = (language: SupportedLanguage) => {
    void i18n.changeLanguage(language);
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError('');
    setShowSecret(false);
  };

  const finalizeSessionResponse = async (response: Response) => {
    if (response.ok) {
      const data: {
        valid?: unknown;
        role?: string;
        engineType?: string;
        scoped?: unknown;
        apiKeyId?: unknown;
        deniedPermissions?: unknown;
        account?: AccountSummary;
      } = await response.json().catch(() => ({}));

      if (data.valid !== true) {
        setError(t('login.connectionError'));
        return;
      }
      if ((await authApi.getSession()).status === 401) {
        setError(t('login.sessionNotKept'));
        return;
      }
      setApiKey('');
      setPassword('');
      setConfirmPassword('');
      onLogin({
        role: data.role,
        engineType: typeof data.engineType === 'string' ? data.engineType : undefined,
        scoped: data.scoped === true,
        apiKeyId: typeof data.apiKeyId === 'string' && data.apiKeyId.length > 0 ? data.apiKeyId : undefined,
        deniedPermissions: normalizeDeniedPermissions(data.deniedPermissions),
        account: data.account ?? null,
      });
    } else {
      const errorData: { message?: unknown } = await response.json().catch(() => ({}));
      const msg = Array.isArray(errorData.message)
        ? String(errorData.message[0] ?? '')
        : typeof errorData.message === 'string'
          ? errorData.message
          : '';
      const reason = response.status < 500 && msg ? msg : '';
      setError(reason || t(response.status === 401 ? 'login.invalidKey' : 'login.connectionError'));
    }
  };

  const handleAccountLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const response = await accountApi.login({ username: username.trim(), password });
      await finalizeSessionResponse(response);
    } catch {
      setError(t('login.connectionError'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleAccountRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }
    if (password.length < 6) {
      setError('Password minimal 6 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const response = await accountApi.register({
        username: username.trim(),
        displayName: displayName.trim() || undefined,
        password,
      });
      await finalizeSessionResponse(response);
    } catch {
      setError(t('login.connectionError'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim() || !username.trim() || !password) {
      setError('Master Admin Key, Username, dan Password wajib diisi.');
      return;
    }
    if (password.length < 6) {
      setError('Password minimal 6 karakter.');
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const response = await accountApi.bootstrap({
        adminApiKey: apiKey.trim(),
        username: username.trim(),
        displayName: displayName.trim() || undefined,
        password,
      });
      await finalizeSessionResponse(response);
    } catch {
      setError(t('login.connectionError'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleApiKeyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = apiKey.trim();
    if (!key) {
      setError(t('login.apiKeyRequired'));
      return;
    }
    setIsLoading(true);
    setError('');
    try {
      const response = await authApi.createSession(key);
      await finalizeSessionResponse(response);
    } catch {
      setError(t('login.connectionError'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <div className="login-logo">
          <img src="/openwa_logo.webp" alt="OpenWA" className="logo-icon" />
          <span className="version-info">
            {t('login.version', {
              version: __APP_VERSION__,
              date: new Date(__BUILD_TIME__).toISOString().slice(0, 10).replace(/-/g, ''),
            })}
          </span>
        </div>

        <div className="login-language">
          <Languages size={18} />
          <CustomSelect
            value={currentLang}
            onChange={value => changeLanguage(value as SupportedLanguage)}
            options={languageOptions.map(opt => ({ value: opt.value, label: opt.label }))}
            ariaLabel={t('common.language')}
          />
        </div>

        {notice && (
          <div className="login-notice" role="alert">
            {notice}
          </div>
        )}

        {!loadingConfig && hasAnyAccount && mode !== 'api_key' && (
          <div className="login-mode-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'account_login'}
              className={`login-mode-tab ${mode === 'account_login' ? 'active' : ''}`}
              onClick={() => switchMode('account_login')}
            >
              <LogIn size={16} />
              <span>Masuk Akun</span>
            </button>
            {allowRegistration && (
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'account_register'}
                className={`login-mode-tab ${mode === 'account_register' ? 'active' : ''}`}
                onClick={() => switchMode('account_register')}
              >
                <UserPlus size={16} />
                <span>Daftar Baru</span>
              </button>
            )}
          </div>
        )}

        {mode === 'bootstrap_admin' && (
          <form onSubmit={handleBootstrapAdmin} className="login-form">
            <div className="bootstrap-banner">
              <ShieldCheck size={18} />
              <div>
                <strong>Setup Akun Super Admin Pertama</strong>
                <p>Masukkan Admin Key dari VPS (<code>openwa key</code>) lalu buat username & password Anda.</p>
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="bootstrapApiKey">Master Admin API Key</label>
              <div className="input-wrapper">
                <input
                  id="bootstrapApiKey"
                  type="password"
                  value={apiKey}
                  onChange={e => setApiKey(e.target.value)}
                  placeholder="owa_k1_..."
                  autoComplete="off"
                />
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="bootstrapUser">Username Super Admin</label>
              <div className="input-wrapper">
                <input
                  id="bootstrapUser"
                  type="text"
                  className="plain-input"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder="contoh: admin"
                  autoComplete="username"
                />
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="bootstrapName">Nama Tampilan</label>
              <div className="input-wrapper">
                <input
                  id="bootstrapName"
                  type="text"
                  className="plain-input"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder="contoh: Super Admin"
                />
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="bootstrapPass">Password Baru (min. 6 karakter)</label>
              <div className="input-wrapper">
                <input
                  id="bootstrapPass"
                  type={showSecret ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="toggle-visibility"
                  onClick={() => setShowSecret(!showSecret)}
                  aria-label="Toggle password"
                >
                  {showSecret ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
              {error && (
                <span className="error-message" role="alert">
                  {error}
                </span>
              )}
            </div>

            <button type="submit" className="connect-btn" disabled={isLoading}>
              {isLoading ? 'Membuat Akun...' : 'Buat Super Admin & Masuk'}
            </button>
          </form>
        )}

        {mode === 'account_login' && (
          <form onSubmit={handleAccountLogin} className="login-form">
            <div className="input-group">
              <label htmlFor="loginUsername">Username</label>
              <div className="input-wrapper">
                <input
                  id="loginUsername"
                  type="text"
                  className="plain-input"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder="Masukkan username Anda"
                  autoComplete="username"
                />
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="loginPassword">Password</label>
              <div className="input-wrapper">
                <input
                  id="loginPassword"
                  type={showSecret ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="toggle-visibility"
                  onClick={() => setShowSecret(!showSecret)}
                  aria-label="Toggle password"
                >
                  {showSecret ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
              {error && (
                <span className="error-message" role="alert">
                  {error}
                </span>
              )}
            </div>

            <button type="submit" className="connect-btn" disabled={isLoading}>
              {isLoading ? t('login.connecting') : 'Masuk ke Akun'}
            </button>
          </form>
        )}

        {mode === 'account_register' && (
          <form onSubmit={handleAccountRegister} className="login-form">
            <div className="input-group">
              <label htmlFor="regUsername">Username</label>
              <div className="input-wrapper">
                <input
                  id="regUsername"
                  type="text"
                  className="plain-input"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder="contoh: operator_absen"
                  autoComplete="username"
                />
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="regDisplayName">Nama Lengkap / Instansi</label>
              <div className="input-wrapper">
                <input
                  id="regDisplayName"
                  type="text"
                  className="plain-input"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder="contoh: Budi Santoso"
                />
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="regPassword">Password (min. 6 karakter)</label>
              <div className="input-wrapper">
                <input
                  id="regPassword"
                  type={showSecret ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="toggle-visibility"
                  onClick={() => setShowSecret(!showSecret)}
                  aria-label="Toggle password"
                >
                  {showSecret ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="regConfirmPassword">Ulangi Password</label>
              <div className="input-wrapper">
                <input
                  id="regConfirmPassword"
                  type={showSecret ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Ketik ulang password"
                  autoComplete="new-password"
                />
              </div>
              {error && (
                <span className="error-message" role="alert">
                  {error}
                </span>
              )}
            </div>

            <button type="submit" className="connect-btn" disabled={isLoading}>
              {isLoading ? 'Membuat Akun...' : 'Daftar & Masuk'}
            </button>
          </form>
        )}

        {mode === 'api_key' && (
          <form onSubmit={handleApiKeyLogin} className="login-form">
            <div className="input-group">
              <label htmlFor="apiKey">{t('login.apiKey')}</label>
              <div className="input-wrapper">
                <input
                  id="apiKey"
                  type={showSecret ? 'text' : 'password'}
                  value={apiKey}
                  onChange={e => setApiKey(e.target.value)}
                  placeholder={t('login.apiKeyPlaceholder')}
                  className={error ? 'error' : ''}
                  aria-invalid={error ? true : undefined}
                />
                <button
                  type="button"
                  className="toggle-visibility"
                  onClick={() => setShowSecret(!showSecret)}
                  aria-label={showSecret ? t('common.hideApiKey') : t('common.showApiKey')}
                >
                  {showSecret ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
              {error && (
                <span id="apiKey-error" className="error-message" role="alert">
                  {error}
                </span>
              )}
            </div>

            <button type="submit" className="connect-btn" disabled={isLoading}>
              {isLoading ? t('login.connecting') : t('login.connect')}
            </button>
          </form>
        )}

        <div className="login-alt-switch">
          {mode !== 'api_key' ? (
            <button type="button" className="alt-mode-btn" onClick={() => switchMode('api_key')}>
              <KeyRound size={15} />
              <span>Masuk menggunakan API Key</span>
            </button>
          ) : (
            <button
              type="button"
              className="alt-mode-btn"
              onClick={() => switchMode(hasAnyAccount ? 'account_login' : 'bootstrap_admin')}
            >
              <LogIn size={15} />
              <span>{hasAnyAccount ? 'Kembali ke Login Akun (Username & Password)' : 'Setup Super Admin Pertama'}</span>
            </button>
          )}
        </div>
      </div>

      <footer className="login-footer">
        <span>{t('login.footer')}</span>
        <a
          href="https://github.com/rmyndharis/OpenWA"
          target="_blank"
          rel="noopener noreferrer"
          className="github-link"
          aria-label="GitHub"
        >
          <GithubIcon size={18} />
        </a>
      </footer>
    </div>
  );
}
