import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Sparkles,
  User,
} from "lucide-react";
import { loginAccount, registerAccount } from "../api";
import type { AuthResponse } from "../types";

interface AuthViewProps {
  initialMode?: "login" | "register";
  onAuthenticated: (auth: AuthResponse) => void;
  onCancel?: () => void;
}

export default function AuthView({
  initialMode = "login",
  onAuthenticated,
  onCancel,
}: AuthViewProps) {
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [agreePrivacy, setAgreePrivacy] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const handleOAuthHint = (provider: string) => {
    setError("");
    setInfo(
      `Đăng nhập bằng ${provider} cần cấu hình OAuth Client ID ở backend. Hiện hãy đăng nhập/đăng ký bằng Email bên dưới.`,
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    if (mode === "register" && (!agreeTerms || !agreePrivacy)) {
      setError("Vui lòng đồng ý với Điều khoản sử dụng và Chính sách bảo mật.");
      return;
    }
    setLoading(true);
    try {
      const auth =
        mode === "login"
          ? await loginAccount({ identifier, password })
          : await registerAccount({ username, email, password, display_name: displayName });
      if (!rememberMe) {
        // Keep session only for current tab when unchecked
        sessionStorage.setItem("vc_auth_token", auth.token);
      }
      onAuthenticated(auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể xác thực.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-white text-slate-900">
      {/* Soft ambient orange glows echoing the screenshot's airy backdrop */}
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
            <ArrowLeft className="h-4 w-4" /> Quay lại
          </button>
        ) : (
          <span />
        )}
        <span className="text-xs font-medium text-slate-500">Tiếng Việt</span>
      </div>

      {/* Centered minimal column */}
      <div className="relative z-10 mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center px-5 pb-14 pt-2">
        {/* Centered brand logo */}
        <div className="mb-7 flex items-center justify-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-400 text-white shadow-sm">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="text-left leading-none">
            <div className="text-xl font-black tracking-tight text-slate-900">
              VISION
            </div>
            <div className="text-sm font-extrabold tracking-widest text-orange-600">
              CLEANSE<span className="text-slate-900">_</span>
            </div>
          </div>
        </div>

        {/* Underline tab switcher (Sign up | Log in) */}
        <div className="mb-5 grid grid-cols-2 border-b border-slate-200">
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError("");
              setInfo("");
            }}
            className={`border-b-2 pb-2.5 text-sm font-semibold transition ${
              mode === "register"
                ? "border-orange-500 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            Đăng ký
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError("");
              setInfo("");
            }}
            className={`border-b-2 pb-2.5 text-sm font-semibold transition ${
              mode === "login"
                ? "border-orange-500 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            Đăng nhập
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
            Đăng nhập với Google
          </button>

          <button
            type="button"
            onClick={() => handleOAuthHint("GitHub")}
            className="flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-800 transition hover:border-orange-300 hover:bg-orange-50/40"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-slate-900">
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
            Đăng nhập với GitHub
          </button>
        </div>

        {/* Divider */}
        <div className="my-5 flex items-center gap-3 text-[11px] text-slate-400">
          <div className="h-px flex-1 bg-slate-200" />
          <span>hoặc</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        {/* Error / Info alerts */}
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

        {/* Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          {mode === "register" && (
            <>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Tên hiển thị (họ và tên)"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Username (vd: kiet_cv)"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
            </>
          )}

          {mode === "login" && (
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Username hoặc email"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
              />
            </div>
          )}

          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type={showPwd ? "text" : "password"}
              required
              minLength={mode === "register" ? 8 : 1}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "register" ? "Mật khẩu (tối thiểu 8 ký tự)" : "Mật khẩu"}
              className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-9 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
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

          <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11px] font-medium text-slate-600">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-orange-600"
            />
            Ghi nhớ đăng nhập
          </label>

          <button
            type="submit"
            disabled={loading}
            className="mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-600 to-amber-500 text-xs font-extrabold uppercase tracking-wider text-white shadow-sm transition hover:brightness-105 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === "login" ? "Bắt đầu" : "Tạo tài khoản"}
          </button>

          {/* Bottom agreement checkboxes */}
          <div className="space-y-1.5 pt-2 text-[11px] text-slate-500">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={agreeTerms}
                onChange={(e) => setAgreeTerms(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded accent-orange-600"
              />
              <span>
                Tôi đã đọc và đồng ý với{" "}
                <span className="underline decoration-slate-400">Điều khoản sử dụng</span>.
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={agreePrivacy}
                onChange={(e) => setAgreePrivacy(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded accent-orange-600"
              />
              <span>
                Tôi đã đọc và đồng ý với{" "}
                <span className="underline decoration-slate-400">Chính sách bảo mật</span>.
              </span>
            </label>
          </div>
        </form>
      </div>
    </div>
  );
}
