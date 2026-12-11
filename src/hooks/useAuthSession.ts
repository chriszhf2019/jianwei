import { useState, useEffect, useCallback } from 'react';
import {
  PASSWORD_MIN_LENGTH,
  passwordPolicyError,
  passwordPolicyErrorMessage,
} from '../shared/passwordPolicy';
import { apiFetch, AUTH_REQUIRED_EVENT } from '../utils/apiClient';

export type AuthMode = 'login' | 'register';

/** 会话鉴权：health 探测、登录/注册/改密/退出与游客横幅状态。 */
export function useAuthSession() {
  const [authRequired, setAuthRequired] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [authUser, setAuthUser] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authTokenInput, setAuthTokenInput] = useState('');
  const [authUsername, setAuthUsername] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [registerUsername, setRegisterUsername] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [registerConfirm, setRegisterConfirm] = useState('');
  const [registrationSubmitted, setRegistrationSubmitted] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authToast, setAuthToast] = useState('');

  const refreshAuthUser = useCallback(async () => {
    try {
      const response = await apiFetch('/api/auth/me');
      const data = response.ok ? await response.json() : null;
      setAuthUser(data?.user || null);
      return data?.user || null;
    } catch {
      setAuthUser(null);
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch('/api/health', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.resolve(null)))
      .then((d) => {
        if (d?.authRequired) setAuthRequired(true);
        if (d?.user?.mustChangePassword) {
          setMustChangePassword(true);
          setAuthRequired(false);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    void refreshAuthUser();
  }, [refreshAuthUser]);

  useEffect(() => {
    const handleAuthRequired = (event: Event) => {
      const detail = (event as CustomEvent).detail || {};
      if (detail.error === 'guest_deep_read_limit' || detail.error === 'guest_deep_read_ip_limit') {
        setAuthError('游客深度解读额度已用尽。注册并等待管理员审批后可继续使用。');
        setAuthMode('register');
        setIsAuthModalOpen(true);
        void refreshAuthUser();
        return;
      }
      if (detail.error === 'password_change_required') {
        setMustChangePassword(true);
        return;
      }
      // registration_required 仅来自显式 authPrompt 调用
      setAuthError(detail.message || '该功能需要注册并完成审批。');
      setAuthMode('register');
      setIsAuthModalOpen(true);
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);
  }, [refreshAuthUser]);

  useEffect(() => {
    if (!authToast) return;
    const t = window.setTimeout(() => setAuthToast(''), 4000);
    return () => window.clearTimeout(t);
  }, [authToast]);

  const openLogin = useCallback(() => {
    setAuthMode('login');
    setAuthError('');
    setIsAuthModalOpen(true);
  }, []);

  const openRegister = useCallback(() => {
    setAuthMode('register');
    setAuthError('');
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    if (mustChangePassword) return; // 强制改密不可 Esc 关掉
    setIsAuthModalOpen(false);
    setAuthError('');
  }, [mustChangePassword]);

  const submitAuth = useCallback(async () => {
    setAuthError('');
    try {
      const response = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          authTokenInput.trim()
            ? { accessToken: authTokenInput.trim() }
            : { username: authUsername.trim(), password: authPassword }
        ),
      });
      const data = await response.json();
      if (!response.ok || !data?.token) {
        setAuthError(
          data?.error === 'pending_approval'
            ? '账号正在等待管理员审批。'
            : data?.error === 'rejected'
              ? '注册申请未通过，请联系管理员。'
              : '登录失败：账号、密码或访问令牌无效。'
        );
        return;
      }
      setAuthUser(data.user || null);
      if (data.user?.mustChangePassword) {
        setMustChangePassword(true);
        setAuthRequired(false);
        return;
      }
      setAuthRequired(false);
      window.location.reload();
    } catch {
      setAuthError('登录服务不可达，请确认本地服务已启动。');
    }
  }, [authTokenInput, authUsername, authPassword]);

  const submitRegistration = useCallback(async () => {
    setAuthError('');
    setRegistrationSubmitted(false);
    if (registerPassword !== registerConfirm) {
      setAuthError('两次输入的密码不一致。');
      return;
    }
    try {
      const response = await apiFetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: registerUsername.trim(),
          password: registerPassword,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setAuthError(
          data?.error === 'username_exists'
            ? '用户名已存在。'
            : data?.error === 'password_too_short' || data?.error === 'password_too_weak'
              ? passwordPolicyErrorMessage(data.error)
              : '注册失败，请检查用户名和密码。'
        );
        return;
      }
      setRegistrationSubmitted(true);
      setRegisterPassword('');
      setRegisterConfirm('');
    } catch {
      setAuthError('注册服务不可达，请稍后重试。');
    }
  }, [registerUsername, registerPassword, registerConfirm]);

  const submitRequiredPasswordChange = useCallback(async () => {
    setAuthError('');
    try {
      const response = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: authPassword,
          newPassword,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setAuthError(
          data?.error === 'password_change_failed' ||
            data?.error === 'password_too_short' ||
            data?.error === 'password_too_weak'
            ? passwordPolicyErrorMessage(data.error === 'password_change_failed' ? passwordPolicyError(newPassword) : data.error)
            : '密码修改失败。'
        );
        return;
      }
      setMustChangePassword(false);
      setAuthRequired(true);
      setNewPassword('');
      setAuthError('密码已修改，请使用新密码重新登录。');
    } catch {
      setAuthError('密码修改服务不可达。');
    }
  }, [authPassword, newPassword]);

  const logout = useCallback(async () => {
    setAuthError('');
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // 即使网络失败也清本地态，避免卡在已失效会话
    }
    setAuthUser(null);
    setMustChangePassword(false);
    setIsAuthModalOpen(false);
    setAuthRequired(true);
    setAuthToast('已退出登录，当前为游客浏览');
    // 刷新以清掉管理员导航与依赖登录态的面板
    window.location.reload();
  }, []);

  const guestDeepRemaining =
    authUser?.isGuest && typeof authUser?.guestDeepRemaining === 'number'
      ? Number(authUser.guestDeepRemaining)
      : authUser?.isGuest
        ? 1
        : null;

  return {
    authRequired,
    mustChangePassword,
    isAuthModalOpen,
    authMode,
    setAuthMode,
    authUser,
    authLoading,
    authTokenInput,
    setAuthTokenInput,
    authUsername,
    setAuthUsername,
    authPassword,
    setAuthPassword,
    registerUsername,
    setRegisterUsername,
    registerPassword,
    setRegisterPassword,
    registerConfirm,
    setRegisterConfirm,
    registrationSubmitted,
    setRegistrationSubmitted,
    newPassword,
    setNewPassword,
    authError,
    authToast,
    guestDeepRemaining,
    openLogin,
    openRegister,
    closeAuthModal,
    submitAuth,
    submitRegistration,
    submitRequiredPasswordChange,
    logout,
    refreshAuthUser,
  };
}

export type AuthSession = ReturnType<typeof useAuthSession>;
