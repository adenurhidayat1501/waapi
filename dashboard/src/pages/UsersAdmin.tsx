import { useState, useEffect, useCallback } from 'react';
import {
  Users,
  UserPlus,
  Pencil,
  Trash2,
  Shield,
  Loader2,
  ToggleLeft,
  ToggleRight,
  Lock,
} from 'lucide-react';
import {
  accountApi,
  type AdminUserAccountItem,
  type PlatformAccountSettings,
} from '../services/api';
import { PageHeader } from '../components/PageHeader';
import { Modal } from '../components/Modal';
import { useToast } from '../hooks/useToast';
import { useRole } from '../hooks/useRole';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import './UsersAdmin.css';

export function UsersAdmin() {
  useDocumentTitle('Kelola Akun User');
  const toast = useToast();
  const { account: myAccount } = useRole();

  const [users, setUsers] = useState<AdminUserAccountItem[]>([]);
  const [settings, setSettings] = useState<PlatformAccountSettings>({
    allowRegistration: true,
    defaultMaxSessions: 3,
  });
  const [defaultQuotaInput, setDefaultQuotaInput] = useState('3');
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  // Create Modal state
  const [showCreate, setShowCreate] = useState(false);
  const [createUsername, setCreateUsername] = useState('');
  const [createDisplayName, setCreateDisplayName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createMaxSessions, setCreateMaxSessions] = useState('3');
  const [createIsSuperAdmin, setCreateIsSuperAdmin] = useState(false);
  const [creating, setCreating] = useState(false);

  // Edit Modal state
  const [editTarget, setEditTarget] = useState<AdminUserAccountItem | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editMaxSessions, setEditMaxSessions] = useState('3');
  const [editIsActive, setEditIsActive] = useState(true);
  const [editIsSuperAdmin, setEditIsSuperAdmin] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirm state
  const [deleteTarget, setDeleteTarget] = useState<AdminUserAccountItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [userList, cfg] = await Promise.all([accountApi.listUsers(), accountApi.getSettings()]);
      setUsers(userList);
      setSettings(cfg);
      setDefaultQuotaInput(String(cfg.defaultMaxSessions));
      setCreateMaxSessions(String(cfg.defaultMaxSessions));
    } catch (err) {
      toast.error('Gagal memuat data akun', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleToggleRegistration = async () => {
    setSavingSettings(true);
    try {
      const next = await accountApi.updateSettings({
        allowRegistration: !settings.allowRegistration,
      });
      setSettings(next);
      toast.success(
        next.allowRegistration ? 'Pendaftaran Publik Diaktifkan' : 'Pendaftaran Publik Ditutup',
        next.allowRegistration
          ? 'Pengunjung kini dapat mendaftar akun sendiri di halaman Login.'
          : 'Hanya Super Admin yang kini dapat menambahkan akun user baru.',
      );
    } catch (err) {
      toast.error('Gagal menyimpan pengaturan', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveDefaultQuota = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(defaultQuotaInput);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 500) {
      toast.error('Kuota tidak valid', 'Masukkan angka bulat 0 - 500 (0 = Tanpa Batas).');
      return;
    }
    setSavingSettings(true);
    try {
      const next = await accountApi.updateSettings({ defaultMaxSessions: parsed });
      setSettings(next);
      toast.success('Kuota Default Disimpan', `User baru yang mendaftar mendapat kuota ${parsed === 0 ? 'Tanpa Batas' : `${parsed} nomor WA`}.`);
    } catch (err) {
      toast.error('Gagal menyimpan kuota', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxSess = Number(createMaxSessions);
    if (!Number.isInteger(maxSess) || maxSess < 0 || maxSess > 500) {
      toast.error('Kuota tidak valid', 'Masukkan angka 0 - 500.');
      return;
    }
    setCreating(true);
    try {
      const created = await accountApi.createUser({
        username: createUsername.trim(),
        displayName: createDisplayName.trim() || undefined,
        password: createPassword,
        maxSessions: maxSess,
        isSuperAdmin: createIsSuperAdmin,
      });
      setUsers(prev => [...prev, created]);
      setShowCreate(false);
      setCreateUsername('');
      setCreateDisplayName('');
      setCreatePassword('');
      setCreateIsSuperAdmin(false);
      toast.success('Akun Berhasil Dibuat', `Akun @${created.username} siap digunakan untuk login.`);
    } catch (err) {
      toast.error('Gagal membuat akun', err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (u: AdminUserAccountItem) => {
    setEditTarget(u);
    setEditDisplayName(u.displayName);
    setEditPassword('');
    setEditMaxSessions(String(u.maxSessions));
    setEditIsActive(u.isActive);
    setEditIsSuperAdmin(u.isSuperAdmin);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const maxSess = Number(editMaxSessions);
    if (!Number.isInteger(maxSess) || maxSess < 0 || maxSess > 500) {
      toast.error('Kuota tidak valid', 'Masukkan angka 0 - 500.');
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await accountApi.updateUser(editTarget.id, {
        displayName: editDisplayName.trim(),
        maxSessions: maxSess,
        isActive: editIsActive,
        isSuperAdmin: editIsSuperAdmin,
        ...(editPassword.trim() ? { password: editPassword } : {}),
      });
      setUsers(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      setEditTarget(null);
      toast.success('Akun Diperbarui', `Perubahan pada @${updated.username} telah disimpan.`);
    } catch (err) {
      toast.error('Gagal memperbarui akun', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await accountApi.deleteUser(deleteTarget.id);
      setUsers(prev => prev.filter(item => item.id !== deleteTarget.id));
      toast.success('Akun Dihapus', `Akun @${deleteTarget.username} beserta session WA miliknya telah dihapus.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error('Gagal menghapus akun', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="users-admin-page loading-center">
        <Loader2 className="animate-spin" size={32} />
      </div>
    );
  }

  return (
    <div className="users-admin-page">
      <PageHeader
        title="Kelola Akun User"
        subtitle="Kelola pengguna, kuota nomor WhatsApp, dan kebijakan pendaftaran mandiri."
        actions={
          <button type="button" className="ua-primary-btn" onClick={() => setShowCreate(true)}>
            <UserPlus size={18} />
            <span>Tambah Akun User</span>
          </button>
        }
      />

      <div className="ua-privacy-banner">
        <Lock size={16} />
        <span>
          <strong>Mode Isolasi Ketat Aktif:</strong> Setiap akun hanya dapat melihat session WhatsApp, QR Code, dan isi obrolan miliknya sendiri. Halaman ini hanya menampilkan jumlah pemakaian kuota, tanpa akses ke obrolan user lain.
        </span>
      </div>

      <section className="ua-settings-card">
        <div className="ua-setting-item">
          <div>
            <h3>Menu Daftar Akun Mandiri (Self-Register)</h3>
            <p>Jika diaktifkan, pengunjung dapat membuat akun sendiri langsung dari tab "Daftar Baru" di halaman Login.</p>
          </div>
          <button
            type="button"
            className={`ua-toggle-btn ${settings.allowRegistration ? 'on' : 'off'}`}
            onClick={handleToggleRegistration}
            disabled={savingSettings}
          >
            {settings.allowRegistration ? <ToggleRight size={24} /> : <ToggleLeft size={24} />}
            <span>{settings.allowRegistration ? 'AKTIF (ON)' : 'NONAKTIF (OFF)'}</span>
          </button>
        </div>

        <form onSubmit={handleSaveDefaultQuota} className="ua-quota-form">
          <div>
            <label htmlFor="defaultMaxSess">Kuota Default Session WA per User Baru (0 = Tanpa Batas)</label>
          </div>
          <div className="ua-quota-controls">
            <input
              id="defaultMaxSess"
              type="number"
              min={0}
              max={500}
              value={defaultQuotaInput}
              onChange={e => setDefaultQuotaInput(e.target.value)}
            />
            <button type="submit" className="ua-secondary-btn" disabled={savingSettings}>
              Simpan Kuota
            </button>
          </div>
        </form>
      </section>

      <section className="ua-table-card">
        <div className="ua-table-header">
          <Users size={18} />
          <h2>Daftar Akun Terdaftar ({users.length})</h2>
        </div>

        <div className="ua-table-wrap">
          <table className="ua-table">
            <thead>
              <tr>
                <th>Username</th>
                <th>Nama Tampilan</th>
                <th>Role</th>
                <th>Status</th>
                <th>Pemakaian Session WA</th>
                <th>Terdaftar</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => {
                const isSelf = myAccount?.id === u.id;
                return (
                  <tr key={u.id}>
                    <td>
                      <strong>@{u.username}</strong>
                      {isSelf && <span className="ua-self-tag">Anda</span>}
                    </td>
                    <td>{u.displayName}</td>
                    <td>
                      <span className={`ua-badge ${u.isSuperAdmin ? 'admin' : 'user'}`}>
                        {u.isSuperAdmin && <Shield size={12} />}
                        {u.isSuperAdmin ? 'Super Admin' : 'User'}
                      </span>
                    </td>
                    <td>
                      <span className={`ua-status ${u.isActive ? 'active' : 'suspended'}`}>
                        {u.isActive ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td>
                      <strong>{u.usedSessions}</strong> / {u.maxSessions === 0 ? '∞' : u.maxSessions} nomor
                    </td>
                    <td>{new Date(u.createdAt).toLocaleDateString()}</td>
                    <td>
                      <div className="ua-row-actions">
                        <button
                          type="button"
                          className="ua-icon-btn"
                          title="Edit / Reset Password"
                          onClick={() => openEditModal(u)}
                        >
                          <Pencil size={15} />
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            className="ua-icon-btn danger"
                            title="Hapus Akun"
                            onClick={() => setDeleteTarget(u)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {showCreate && (
        <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Tambah Akun User Baru">
          <form onSubmit={handleCreateUser} className="ua-modal-form">
            <div className="ua-field">
              <label htmlFor="cuUser">Username</label>
              <input
                id="cuUser"
                type="text"
                value={createUsername}
                onChange={e => setCreateUsername(e.target.value)}
                placeholder="contoh: operator_smk"
                required
                minLength={3}
              />
            </div>
            <div className="ua-field">
              <label htmlFor="cuName">Nama Tampilan</label>
              <input
                id="cuName"
                type="text"
                value={createDisplayName}
                onChange={e => setCreateDisplayName(e.target.value)}
                placeholder="contoh: Operator Absensi SMK"
              />
            </div>
            <div className="ua-field">
              <label htmlFor="cuPass">Password Awal (min. 6 karakter)</label>
              <input
                id="cuPass"
                type="password"
                value={createPassword}
                onChange={e => setCreatePassword(e.target.value)}
                minLength={6}
                required
              />
            </div>
            <div className="ua-field">
              <label htmlFor="cuMax">Batas Maksimal Nomor WhatsApp (0 = Tanpa Batas)</label>
              <input
                id="cuMax"
                type="number"
                min={0}
                max={500}
                value={createMaxSessions}
                onChange={e => setCreateMaxSessions(e.target.value)}
              />
            </div>
            <label className="ua-checkbox">
              <input
                type="checkbox"
                checked={createIsSuperAdmin}
                onChange={e => setCreateIsSuperAdmin(e.target.checked)}
              />
              <span>Jadikan Super Admin (bisa mengelola akun user & infrastruktur server)</span>
            </label>
            <div className="ua-modal-actions">
              <button type="button" className="ua-secondary-btn" onClick={() => setShowCreate(false)}>
                Batal
              </button>
              <button type="submit" className="ua-primary-btn" disabled={creating}>
                {creating ? 'Membuat...' : 'Buat Akun'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {editTarget && (
        <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={`Edit Akun @${editTarget.username}`}>
          <form onSubmit={handleSaveEdit} className="ua-modal-form">
            <div className="ua-field">
              <label htmlFor="euName">Nama Tampilan</label>
              <input
                id="euName"
                type="text"
                value={editDisplayName}
                onChange={e => setEditDisplayName(e.target.value)}
                required
              />
            </div>
            <div className="ua-field">
              <label htmlFor="euMax">Batas Maksimal Nomor WhatsApp (0 = Tanpa Batas)</label>
              <input
                id="euMax"
                type="number"
                min={0}
                max={500}
                value={editMaxSessions}
                onChange={e => setEditMaxSessions(e.target.value)}
              />
            </div>
            <div className="ua-field">
              <label htmlFor="euPass">Reset Password Baru (kosongkan jika tidak ingin mengganti)</label>
              <input
                id="euPass"
                type="password"
                value={editPassword}
                onChange={e => setEditPassword(e.target.value)}
                placeholder="Kosongkan bila tetap"
                minLength={6}
              />
            </div>
            {myAccount?.id !== editTarget.id && (
              <>
                <label className="ua-checkbox">
                  <input type="checkbox" checked={editIsActive} onChange={e => setEditIsActive(e.target.checked)} />
                  <span>Akun Aktif (diizinkan login & mengakses API)</span>
                </label>
                <label className="ua-checkbox">
                  <input
                    type="checkbox"
                    checked={editIsSuperAdmin}
                    onChange={e => setEditIsSuperAdmin(e.target.checked)}
                  />
                  <span>Hak Akses Super Admin</span>
                </label>
              </>
            )}
            <div className="ua-modal-actions">
              <button type="button" className="ua-secondary-btn" onClick={() => setEditTarget(null)}>
                Batal
              </button>
              <button type="submit" className="ua-primary-btn" disabled={savingEdit}>
                {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          open={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          title={`Hapus Akun @${deleteTarget.username}?`}
        >
          <div className="ua-modal-form">
            <p>
              Menghapus akun <strong>@{deleteTarget.username}</strong> akan menghentikan dan menghapus seluruh session WhatsApp serta API Key milik akun tersebut secara permanen.
            </p>
            <div className="ua-modal-actions">
              <button type="button" className="ua-secondary-btn" onClick={() => setDeleteTarget(null)}>
                Batal
              </button>
              <button type="button" className="ua-danger-btn" onClick={handleDeleteUser} disabled={deleting}>
                {deleting ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
