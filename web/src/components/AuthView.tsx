import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  User,
} from "lucide-react";
import { loginAccount, registerAccount } from "../api";
import type { AuthResponse } from "../types";
import TermsModal from "./TermsModal";

interface AuthViewProps {
  lang?: "vi" | "en";
  onLangChange?: (lang: "vi" | "en") => void;
  initialMode?: "login" | "register";
  onAuthenticated: (auth: AuthResponse) => void;
  onCancel?: () => void;
}

type FieldErrors = Partial<
  Record<
    "identifier" | "displayName" | "username" | "email" | "password" | "confirmPassword" | "agreements",
    string
  >
>;

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function friendlyErrorMessage(err: unknown, en: boolean): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|networkerror|load failed/i.test(raw)) {
    return en
      ? "Cannot reach Backend API (http://127.0.0.1:8000). Please make sure the server is running."
      : "Không kết nối được tới máy chủ Backend (http://127.0.0.1:8000). Hãy kiểm tra server đã chạy chưa.";
  }
  return raw || (en ? "An unexpected error occurred. Please try again." : "Đã xảy ra lỗi không xác định. Vui lòng thử lại.");
}

function passwordStrength(pwd: string, en: boolean): { label: string; score: number; color: string } {
  let score = 0;
  if (pwd.length >= 8) score += 1;
  if (/[A-Za-z]/.test(pwd) && /\d/.test(pwd)) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd) || pwd.length >= 12) score += 1;
  if (score <= 1) return { label: en ? "Weak" : "Yếu", score: 1, color: "bg-red-500" };
  if (score === 2) return { label: en ? "Fair" : "Trung bình", score: 2, color: "bg-amber-500" };
  if (score === 3) return { label: en ? "Good" : "Khá", score: 3, color: "bg-orange-500" };
  return { label: en ? "Strong" : "Mạnh", score: 4, color: "bg-emerald-500" };
}

export default function AuthView({
  lang = "vi",
  onLangChange,
  initialMode = "login",
  onAuthenticated,
  onCancel,
}: AuthViewProps) {
  const en = lang === "en";
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [termsOpen, setTermsOpen] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [agreePrivacy, setAgreePrivacy] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const clearFieldError = (field: keyof FieldErrors) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const switchMode = (nextMode: "login" | "register") => {
    setMode(nextMode);
    setError("");
    setInfo("");
    setFieldErrors({});
  };

  const validate = (): boolean => {
    const errs: FieldErrors = {};
    if (mode === "login") {
      const id = identifier.trim();
      if (!id) {
        errs.identifier = en ? "Please enter your username or email." : "Vui lòng nhập username hoặc email.";
      } else if (/\s/.test(id)) {
        errs.identifier = en ? "Username/email cannot contain spaces." : "Username/email không được chứa khoảng trắng.";
      } else if (id.length < 3) {
        errs.identifier = en ? "Must be at least 3 characters." : "Username/email phải có ít nhất 3 ký tự.";
      }
      if (!password) {
        errs.password = en ? "Please enter your password." : "Vui lòng nhập mật khẩu.";
      }
    } else {
      const dname = displayName.trim();
      const uname = username.trim();
      const mail = email.trim();
      if (!dname) {
        errs.displayName = en ? "Please enter your display name." : "Vui lòng nhập tên hiển thị.";
      } else if (dname.length < 2 || dname.length > 80) {
        errs.displayName = en ? "Display name must be 2–80 characters." : "Tên hiển thị phải từ 2 đến 80 ký tự.";
      }
      if (!uname) {
        errs.username = en ? "Please enter a username." : "Vui lòng nhập username.";
      } else if (!USERNAME_RE.test(uname)) {
        errs.username = en
          ? "3–32 characters: letters, numbers, '_', '-' only."
          : "Username 3–32 ký tự, chỉ gồm chữ không dấu, số, '_' hoặc '-'.";
      }
      if (!mail) {
        errs.email = en ? "Please enter your email." : "Vui lòng nhập email.";
      } else if (!EMAIL_RE.test(mail)) {
        errs.email = en ? "Please enter a valid email address." : "Định dạng email không hợp lệ.";
      }
      if (!password) {
        errs.password = en ? "Please enter a password." : "Vui lòng nhập mật khẩu.";
      } else if (password.length < 8) {
        errs.password = en ? "Password must be at least 8 characters." : "Mật khẩu phải có ít nhất 8 ký tự.";
      } else if (password.length > 128) {
        errs.password = en ? "Password must not exceed 128 characters." : "Mật khẩu không được vượt quá 128 ký tự.";
      } else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        errs.password = en ? "Include both letters and numbers." : "Mật khẩu nên gồm cả chữ cái và chữ số.";
      }
      if (!confirmPassword) {
        errs.confirmPassword = en ? "Please confirm your password." : "Vui lòng nhập lại mật khẩu.";
      } else if (confirmPassword !== password) {
        errs.confirmPassword = en ? "Passwords do not match." : "Mật khẩu nhập lại không khớp.";
      }
      if (!agreeTerms || !agreePrivacy) {
        errs.agreements = en
          ? "Please agree to the Terms of Service and Privacy Policy."
          : "Vui lòng đồng ý với Điều khoản sử dụng và Chính sách bảo mật.";
      }
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleOAuthHint = (provider: string) => {
    setError("");
    setInfo(
      en
        ? `${provider} sign-in requires configuring an OAuth Client ID on the backend. Please use Email below for now.`
        : `Đăng nhập bằng ${provider} cần cấu hình OAuth Client ID ở backend. Hiện hãy đăng nhập/đăng ký bằng Email bên dưới.`,
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    if (!validate()) return;

    setLoading(true);
    try {
      const auth =
        mode === "login"
          ? await loginAccount({ identifier: identifier.trim(), password })
          : await registerAccount({
              username: username.trim(),
              email: email.trim(),
              password,
              display_name: displayName.trim(),
            });
      if (!rememberMe) {
        sessionStorage.setItem("vc_auth_token", auth.token);
      }
      onAuthenticated(auth);
    } catch (err) {
      setError(friendlyErrorMessage(err, en));
    } finally {
      setLoading(false);
    }
  };

  const inputClass = (hasError: boolean) =>
    `h-10 w-full rounded-lg border bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 ${
      hasError
        ? "border-red-400 focus:border-red-500 focus:ring-2 focus:ring-red-500/15"
        : "border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
    }`;

  const strength = passwordStrength(password, en);

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-white text-slate-900">
      {/* Soft ambient orange glows */}
      <div className="pointer-events-none fixed -left-28 top-1/4 h-96 w-96 rounded-full bg-orange-100/70 blur-3xl" />
      <div className="pointer-events-none fixed -right-28 top-1/3 h-96 w-96 rounded-full bg-amber-100/70 blur-3xl" />

      {/* Minimal top bar */}
      <div className="relative z-10 flex items-center justify-between px-6 py-5 sm:px-10">
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" /> {en ? "Back" : "Quay lại"}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => onLangChange?.(en ? "vi" : "en")}
          className="rounded-full border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:border-orange-300 hover:text-orange-600"
        >
          {en ? "EN" : "VI"}
        </button>
      </div>

      {/* Centered minimal column */}
      <div className="relative z-10 mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center px-5 pb-14 pt-2">
        {/* Centered brand logo */}
        <div className="mb-7 flex items-center justify-center gap-2.5">
          <img
            src="/logo.png"
            alt="VisionCleanse"
            className="h-12 w-12 rounded-xl object-contain"
          />
          <div className="text-left leading-none">
            <div className="text-xl font-black tracking-tight text-slate-900">
              VISION
            </div>
            <div className="text-sm font-extrabold tracking-widest text-orange-600">
              CLEANSE<span className="text-slate-900">_</span>
            </div>
          </div>
        </div>

        {/* Underline tab switcher */}
        <div className="mb-5 grid grid-cols-2 border-b border-slate-200">
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`border-b-2 pb-2.5 text-sm font-semibold transition ${
              mode === "register"
                ? "border-orange-500 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {en ? "Sign up" : "Đăng ký"}
          </button>
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`border-b-2 pb-2.5 text-sm font-semibold transition ${
              mode === "login"
                ? "border-orange-500 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {en ? "Log in" : "Đăng nhập"}
          </button>
        </div>

        {/* Stacked OAuth buttons */}
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => handleOAuthHint("Google")}
            className="flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-800 transition hover:border-orange-300 hover:bg-orange-50/40"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
            </svg>
            {en ? "Log in with Google" : "Đăng nhập với Google"}
          </button>

          <button
            type="button"
            onClick={() => handleOAuthHint("GitHub")}
            className="flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-800 transition hover:border-orange-300 hover:bg-orange-50/40"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-slate-900">
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
            {en ? "Log in with GitHub" : "Đăng nhập với GitHub"}
          </button>
        </div>

        {/* Divider */}
        <div className="my-5 flex items-center gap-3 text-[11px] text-slate-400">
          <div className="h-px flex-1 bg-slate-200" />
          <span>{en ? "or" : "hoặc"}</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        {/* Global Error / Info alerts */}
        {error && (
          <div className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {info && (
          <div className="mb-3 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-medium text-orange-800">
            {info}
          </div>
        )}

        {/* Form (noValidate so our custom Vietnamese error messages always show cleanly) */}
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
          {mode === "register" && (
            <>
              <div>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => {
                      setDisplayName(e.target.value);
                      clearFieldError("displayName");
                    }}
                    placeholder={en ? "Display name (full name)" : "Tên hiển thị (họ và tên)"}
                    className={inputClass(Boolean(fieldErrors.displayName))}
                  />
                </div>
                {fieldErrors.displayName && (
                  <p className="mt-1 text-[11px] font-medium text-red-600">
                    {fieldErrors.displayName}
                  </p>
                )}
              </div>

              <div>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      clearFieldError("username");
                    }}
                    placeholder={en ? "Username (e.g. kiet_cv)" : "Username (vd: kiet_cv)"}
                    className={inputClass(Boolean(fieldErrors.username))}
                  />
                </div>
                {fieldErrors.username && (
                  <p className="mt-1 text-[11px] font-medium text-red-600">
                    {fieldErrors.username}
                  </p>
                )}
              </div>

              <div>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearFieldError("email");
                    }}
                    placeholder="Email"
                    className={inputClass(Boolean(fieldErrors.email))}
                  />
                </div>
                {fieldErrors.email && (
                  <p className="mt-1 text-[11px] font-medium text-red-600">{fieldErrors.email}</p>
                )}
              </div>
            </>
          )}

          {mode === "login" && (
            <div>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    clearFieldError("identifier");
                  }}
                  placeholder={en ? "Username or email" : "Username hoặc email"}
                  className={inputClass(Boolean(fieldErrors.identifier))}
                />
              </div>
              {fieldErrors.identifier && (
                <p className="mt-1 text-[11px] font-medium text-red-600">
                  {fieldErrors.identifier}
                </p>
              )}
            </div>
          )}

          <div>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type={showPwd ? "text" : "password"}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  clearFieldError("password");
                }}
                placeholder={
                  mode === "register"
                    ? en
                      ? "Password (8+ chars, letters & numbers)"
                      : "Mật khẩu (tối thiểu 8 ký tự, chữ + số)"
                    : en
                      ? "Password"
                      : "Mật khẩu"
                }
                className={`${inputClass(Boolean(fieldErrors.password))} pr-9`}
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
              >
                {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {mode === "register" && password.length > 0 && (
              <div className="mt-1.5 flex items-center gap-2">
                <div className="grid flex-1 grid-cols-4 gap-1">
                  {[1, 2, 3, 4].map((lvl) => (
                    <span
                      key={lvl}
                      className={`h-1 rounded-full transition ${
                        lvl <= strength.score ? strength.color : "bg-slate-200"
                      }`}
                    />
                  ))}
                </div>
                <span className="text-[10px] font-semibold text-slate-500">{strength.label}</span>
              </div>
            )}
            {fieldErrors.password && (
              <p className="mt-1 text-[11px] font-medium text-red-600">{fieldErrors.password}</p>
            )}
          </div>

          {mode === "register" && (
            <div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type={showConfirmPwd ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    clearFieldError("confirmPassword");
                  }}
                  placeholder={en ? "Confirm password" : "Nhập lại mật khẩu"}
                  className={`${inputClass(Boolean(fieldErrors.confirmPassword))} pr-9`}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPwd((v) => !v)}
                  aria-label={showConfirmPwd ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  {showConfirmPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {fieldErrors.confirmPassword && (
                <p className="mt-1 text-[11px] font-medium text-red-600">
                  {fieldErrors.confirmPassword}
                </p>
              )}
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11px] font-medium text-slate-600">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-orange-600"
            />
            {en ? "Remember me" : "Ghi nhớ đăng nhập"}
          </label>

          <button
            type="submit"
            disabled={loading}
            className="mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-600 to-amber-500 text-xs font-extrabold uppercase tracking-wider text-white shadow-sm transition hover:brightness-105 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === "login"
              ? en
                ? "Get started"
                : "Bắt đầu"
              : en
                ? "Create account"
                : "Tạo tài khoản"}
          </button>

          {/* Bottom agreement checkboxes */}
          {mode === "register" && (
            <div className="space-y-1.5 pt-2 text-[11px] text-slate-500">
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={agreeTerms}
                  onChange={(e) => {
                    setAgreeTerms(e.target.checked);
                    clearFieldError("agreements");
                  }}
                  className="mt-0.5 h-3.5 w-3.5 rounded accent-orange-600"
                />
                <span>
                  {en ? "I have read and agree to the " : "Tôi đã đọc và đồng ý với "}
                  <button
                    type="button"
                    onClick={() => setTermsOpen(true)}
                    className="font-semibold text-orange-600 underline decoration-orange-300 hover:text-orange-700"
                  >
                    {en ? "Terms of Service" : "Điều khoản sử dụng"}
                  </button>
                  .
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={agreePrivacy}
                  onChange={(e) => {
                    setAgreePrivacy(e.target.checked);
                    clearFieldError("agreements");
                  }}
                  className="mt-0.5 h-3.5 w-3.5 rounded accent-orange-600"
                />
                <span>
                  {en ? "I have read and acknowledge the " : "Tôi đã đọc và đồng ý với "}
                  <span className="underline decoration-slate-400">
                    {en ? "Privacy Policy" : "Chính sách bảo mật"}
                  </span>
                  .
                </span>
              </label>
              {fieldErrors.agreements && (
                <p className="text-[11px] font-medium text-red-600">{fieldErrors.agreements}</p>
              )}
            </div>
          )}
        </form>

        <div className="mt-5 text-center text-[11px] text-slate-500">
          <button
            type="button"
            onClick={() => setTermsOpen(true)}
            className="underline decoration-slate-300 transition hover:text-orange-600 hover:decoration-orange-400"
          >
            {en ? "Terms of Use" : "Điều khoản sử dụng"}
          </button>
        </div>
      </div>
      <TermsModal open={termsOpen} onClose={() => setTermsOpen(false)} lang={lang} />
    </div>
  );
}
