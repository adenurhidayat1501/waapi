import { useState, useEffect } from 'react';
import { Copy, Check, Eye, EyeOff, RefreshCw, KeyRound, Lock, User, Loader2, Shield } from 'lucide-react';
import { accountApi, type MyAccountProfile } from '../services/api';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../hooks/useToast';
import { useRole } from '../hooks/useRole';
import { copyToClipboard } from '../utils/clipboard';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import './Account.css';

export function Account() {
  useDocumentTitle('Akun & API Key Saya');
  const toast = useToast();
  const { setAccount } = useRole();

  const [profile, setProfile] = useState<MyAccountProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    let active = true;
    accountApi
      .getMe()
      .then(data => {
        if (!active) return;
        setProfile(data);
        setAccount?.(data.account);
      })
      .catch(err => {
        if (!active) return;
        toast.error('Gagal memuat profil akun', err instanceof Error ? err.message : undefined);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setAccount, toast]);

  const handleCopyKey = async () => {
    if (!profile?.personalApiKey) return;
    const ok = await copyToClipboard(profile.personalApiKey);
    if (ok) {
      setCopied(true);
      toast.success('API Key disalin', 'Personal API Key berhasil disalin ke clipboard.');
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const handleRegenerateKey = async () => {
    setRegenerating(true);
    try {
      const updated = await accountApi.regenerateKey();
      setProfile(updated);
      setShowKey(true);
      setConfirmRegen(false);
      toast.success('API Key Diperbarui', 'API Key lama otomatis hangus. Segera perbarui key di aplikasi Anda.');
    } catch (err) {
      toast.error('Gagal memperbarui API Key', err instanceof Error ? err.message : undefined);
    } finally {
      setRegenerating(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast.error('Password terlalu pendek', 'Password baru minimal 6 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Konfirmasi tidak cocok', 'Password baru dan konfirmasi password tidak sama.');
      return;
    }
    setSavingPassword(true);
    try {
      await accountApi.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password Berhasil Diubah', 'Gunakan password baru untuk login berikutnya.');
    } catch (err) {
      toast.error('Gagal mengubah password', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) {
    return (
      <div className="account-page loading-center">
        <Loader2 className="animate-spin" size={32} />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="account-page">
        <PageHeader title="Akun & API Key Saya" subtitle="Kelola profil, kuota nomor WhatsApp, dan API Key pribadi akun Anda." />
        <div className="account-card">
          <p>Anda saat ini login menggunakan Master API Key sistem (bukan akun user). Silakan logout lalu login menggunakan Username & Password.</p>
        </div>
      </div>
    );
  }

  const { account, personalApiKey, apiKeyPrefix } = profile;
  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://waapi.dadofy.xyz';
  const quotaLabel =
    account.maxSessions === 0
      ? `${account.usedSessions} dipakai (Tanpa Batas)`
      : `${account.usedSessions} / ${account.maxSessions} Nomor WhatsApp`;

  return (
    <div className="account-page">
      <PageHeader
        title="Akun & API Key Saya"
        subtitle="Seluruh nomor WhatsApp, obrolan, dan API Key di halaman ini terisolasi khusus untuk akun Anda."
      />

      <div className="account-grid">
        <section className="account-card">
          <div className="account-card-header">
            <User size={20} />
            <h2>Informasi Akun</h2>
          </div>
          <div className="account-info-list">
            <div className="account-info-row">
              <span>Username</span>
              <strong>@{account.username}</strong>
            </div>
            <div className="account-info-row">
              <span>Nama Tampilan</span>
              <strong>{account.displayName}</strong>
            </div>
            <div className="account-info-row">
              <span>Tipe Akun</span>
              <span className={`account-role-badge ${account.isSuperAdmin ? 'admin' : 'user'}`}>
                <Shield size={13} />
                {account.isSuperAdmin ? 'Super Admin' : 'Akun User'}
              </span>
            </div>
            <div className="account-info-row">
              <span>Kuota Session WA</span>
              <strong>{quotaLabel}</strong>
            </div>
          </div>
        </section>

        <section className="account-card">
          <div className="account-card-header">
            <KeyRound size={20} />
            <h2>Personal API Key (Integrasi Aplikasi / Web)</h2>
          </div>
          <p className="account-desc">
            Gunakan key ini pada header <code>X-API-Key</code> di aplikasi Anda (misalnya Web Absensi). Key ini
            <strong> hanya dapat mengakses session WhatsApp milik akun @{account.username}</strong>.
          </p>

          <div className="apikey-box">
            <input
              type={showKey ? 'text' : 'password'}
              readOnly
              value={personalApiKey ?? `${apiKeyPrefix ?? 'owa_k1_'}••••••••••••••••••••••••`}
              aria-label="Personal API Key"
            />
            {personalApiKey && (
              <>
                <button
                  type="button"
                  className="icon-action-btn"
                  onClick={() => setShowKey(v => !v)}
                  title={showKey ? 'Sembunyikan' : 'Tampilkan'}
                >
                  {showKey ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
                <button type="button" className="icon-action-btn primary" onClick={handleCopyKey} title="Salin API Key">
                  {copied ? <Check size={18} /> : <Copy size={18} />}
                </button>
              </>
            )}
          </div>

          {!confirmRegen ? (
            <button type="button" className="secondary-btn" onClick={() => setConfirmRegen(true)}>
              <RefreshCw size={16} />
              <span>Generate Ulang API Key</span>
            </button>
          ) : (
            <div className="regen-confirm-box">
              <p>Yakin ingin membuat API Key baru? API Key lama di aplikasi eksternal Anda harus diganti dengan yang baru.</p>
              <div className="regen-confirm-actions">
                <button type="button" className="danger-btn" onClick={handleRegenerateKey} disabled={regenerating}>
                  {regenerating ? 'Memproses...' : 'Ya, Generate Baru'}
                </button>
                <button type="button" className="secondary-btn" onClick={() => setConfirmRegen(false)}>
                  Batal
                </button>
              </div>
            </div>
          )}

          <div className="api-snippet">
            <span className="snippet-label">Contoh Endpoint Kirim Pesan:</span>
            <pre>{`POST ${originUrl}/api/sessions/{SESSION_ID}/messages/send-text
Headers:
  Content-Type: application/json
  X-API-Key: ${showKey && personalApiKey ? personalApiKey : 'API_KEY_AKUN_ANDA'}
Body:
  {"chatId": "628123456789@c.us", "text": "Halo dari akun @${account.username}!"}`}</pre>
          </div>
        </section>

        <section className="account-card">
          <div className="account-card-header">
            <Lock size={20} />
            <h2>Ganti Password Akun</h2>
          </div>
          <form onSubmit={handleChangePassword} className="password-form">
            <div className="form-field">
              <label htmlFor="curPass">Password Saat Ini</label>
              <input
                id="curPass"
                type="password"
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="newPass">Password Baru (min. 6 karakter)</label>
              <input
                id="newPass"
                type="password"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                minLength={6}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="confPass">Konfirmasi Password Baru</label>
              <input
                id="confPass"
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                minLength={6}
                required
              />
            </div>
            <button type="submit" className="primary-save-btn" disabled={savingPassword}>
              {savingPassword ? 'Menyimpan...' : 'Simpan Password Baru'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
