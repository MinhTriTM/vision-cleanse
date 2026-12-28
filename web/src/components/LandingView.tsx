import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Code2,
  Database,
  FileArchive,
  GitCompareArrows,
  HeartPulse,
  Lock,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Tag,
} from "lucide-react";

interface LandingViewProps {
  onLogin: () => void;
  onRegister: () => void;
}

const CYCLE_ICONS = [Sparkles, ScanSearch, ShieldCheck, Code2];

const WORKFLOW_TABS = [
  {
    id: "dedup",
    label: "Phát hiện trùng",
    heading: "Lọc trùng 2 vòng thông minh",
    subheading: "Bắt cả ảnh copy-paste lẫn ảnh resize, nén lại JPEG.",
    body: "Vòng 1 dùng MD5 / SHA-256 để phát hiện file giống hệt. Vòng 2 dùng pHash & dHash tự cài đặt bằng Pillow + numpy, ưu tiên giữ test > val > train để ngăn rò rỉ dữ liệu.",
    bullets: ["Tự động gộp nhóm với Union-Find", "Hỗ trợ luật near_mode: OR / AND", "Quy tắc chọn keeper tất định"],
    icon: GitCompareArrows,
  },
  {
    id: "health",
    label: "Sức khỏe ảnh",
    heading: "Kiểm định toàn diện dataset",
    subheading: "Phát hiện sớm file lỗi trước khi đưa vào huấn luyện.",
    body: "Tự động rà soát file rỗng 0 byte, ảnh hỏng, ảnh trơn đơn sắc, ảnh quá nhỏ, trùng tên khác nội dung và các bất thường trong thư mục split.",
    bullets: ["Chẩn đoán nhãn YOLO .txt chi tiết", "Cảnh báo dòng sai định dạng / rỗng", "Phát hiện class id ngoài data.yaml"],
    icon: HeartPulse,
  },
  {
    id: "sync",
    label: "Đồng bộ nhãn",
    heading: "Không bao giờ xóa cứng",
    subheading: "Xung đột nhãn giữ nguyên để bạn rà soát tay.",
    body: "Khi chạy Apply, file trùng và file nhãn YOLO tương ứng được chuyển vào thư mục quarantine kèm manifest.json để khôi phục (Undo) bất kỳ lúc nào. Hỗ trợ đồng bộ COCO JSON.",
    bullets: ["Mặc định Dry-run an toàn tuyệt đối", "Xuất manifest.json hỗ trợ Undo", "Không ghi đè file COCO gốc"],
    icon: Tag,
  },
] as const;

const INTEGRATIONS = [
  "YOLOv8",
  "COCO JSON",
  "Google Drive",
  "Kaggle",
  "Google Colab",
  "Hugging Face",
  "Pillow & NumPy",
  "FastAPI",
];

function Interactive3DBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const linkDist = 145;
    const mouseRadius = 210;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    type Neuron = {
      x: number;
      y: number;
      vx: number;
      vy: number;
      r: number;
      energy: number;
    };
    let neurons: Neuron[] = [];

    const buildNetwork = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const count = Math.min(95, Math.max(40, Math.floor((width * height) / 16000)));
      neurons = [];
      for (let i = 0; i < count; i++) {
        neurons.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.45,
          vy: (Math.random() - 0.5) * 0.45,
          r: 2 + Math.random() * 1.8,
          energy: 0,
        });
      }
    };

    buildNetwork();

    const mouse = { x: -9999, y: -9999, active: false };
    const onMove = (e: MouseEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    };
    const onLeave = () => {
      mouse.active = false;
    };

    window.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    window.addEventListener("resize", buildNetwork);

    let rafId = 0;
    const tick = () => {
      ctx.clearRect(0, 0, width, height);

      // Update neuron positions and mouse activation energy
      for (const n of neurons) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 0 || n.x > width) n.vx *= -1;
        if (n.y < 0 || n.y > height) n.vy *= -1;

        let targetEnergy = 0;
        if (mouse.active) {
          const dist = Math.hypot(n.x - mouse.x, n.y - mouse.y);
          if (dist < mouseRadius) {
            const p = 1 - dist / mouseRadius;
            targetEnergy = p * p * (3 - 2 * p);
          }
        }
        // Smooth fade back to resting state when cursor leaves
        n.energy += (targetEnergy - n.energy) * 0.12;
      }

      // Draw synapses between nearby neurons
      for (let i = 0; i < neurons.length; i++) {
        const a = neurons[i];
        for (let j = i + 1; j < neurons.length; j++) {
          const b = neurons[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist < linkDist) {
            const fade = 1 - dist / linkDist;
            const e = Math.max(a.energy, b.energy);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            if (e > 0.04) {
              const g = Math.round(145 - e * 40);
              ctx.strokeStyle = `rgba(249, ${g}, 42, ${fade * (0.2 + e * 0.65)})`;
              ctx.lineWidth = 0.7 + e * 1.25;
            } else {
              ctx.strokeStyle = `rgba(148, 163, 184, ${fade * 0.22})`;
              ctx.lineWidth = 0.7;
            }
            ctx.stroke();
          }
        }

        // Direct neural links toward the cursor when hovered
        if (mouse.active && a.energy > 0.05) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.strokeStyle = `rgba(234, 88, 12, ${a.energy * 0.45})`;
          ctx.lineWidth = 0.6 + a.energy * 1.1;
          ctx.stroke();
        }
      }

      // Draw neuron nodes (glowing orange when energized, calm slate at rest)
      for (const n of neurons) {
        const rad = n.r * (1 + n.energy * 1.1);
        if (n.energy > 0.05) {
          // Outer soft glow halo
          ctx.beginPath();
          ctx.arc(n.x, n.y, rad * 2.1, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(249, 115, 22, ${n.energy * 0.16})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(n.x, n.y, rad, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(234, 88, 12, ${0.45 + n.energy * 0.5})`;
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(n.x, n.y, rad, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(148, 163, 184, 0.35)";
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("resize", buildNetwork);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
}

function ScrollReveal({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.unobserve(el);
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={`transform transition-all duration-700 ease-out motion-reduce:transform-none motion-reduce:transition-none ${
        visible ? "translate-y-0 opacity-100" : "translate-y-8 opacity-0"
      } ${className}`}
    >
      {children}
    </div>
  );
}

export default function LandingView({ onLogin, onRegister }: LandingViewProps) {
  const [iconIdx, setIconIdx] = useState(0);
  const [activeTab, setActiveTab] = useState<(typeof WORKFLOW_TABS)[number]["id"]>("dedup");
  const [page, setPage] = useState<"home" | "community">("home");
  const [cursor, setCursor] = useState<{ x: number; y: number; active: boolean }>({
    x: -400,
    y: -400,
    active: false,
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIconIdx((i) => (i + 1) % CYCLE_ICONS.length);
    }, 1800);
    return () => window.clearInterval(timer);
  }, []);

  const HeroBadgeIcon = CYCLE_ICONS[iconIdx];
  const currentWf = WORKFLOW_TABS.find((t) => t.id === activeTab) ?? WORKFLOW_TABS[0];
  const CurrentWfIcon = currentWf.icon;

  return (
    <div
      className="relative min-h-screen bg-white text-slate-900"
      onMouseMove={(e) => setCursor({ x: e.clientX, y: e.clientY, active: true })}
      onMouseLeave={() => setCursor((c) => ({ ...c, active: false }))}
    >
      {/* Interactive 3D color-pop dot background that springs back when cursor moves away */}
      <Interactive3DBackground />

      {/* Subtle warm-orange spotlight strictly below content */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-0 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity duration-300"
        style={{
          transform: `translate3d(${cursor.x - 210}px, ${cursor.y - 210}px, 0)`,
          opacity: cursor.active ? 1 : 0,
          background:
            "radial-gradient(circle, rgba(249, 115, 22, 0.12) 0%, rgba(251, 191, 36, 0.05) 35%, transparent 70%)",
        }}
      />
      {/* Sticky Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-slate-100 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
          <button
            type="button"
            onClick={() => {
              setPage("home");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="flex items-center gap-2.5"
          >
            <img
              src="/logo.png"
              alt="VisionCleanse"
              className="h-9 w-9 rounded-lg object-contain"
            />
            <span className="text-base font-extrabold tracking-tight text-slate-900">
              Vision<span className="text-orange-600">Cleanse</span>
            </span>
          </button>

          <nav className="hidden items-center gap-7 text-sm font-medium md:flex">
            <button
              type="button"
              onClick={() => {
                setPage("home");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={`border-b-2 pb-0.5 transition ${
                page === "home"
                  ? "border-orange-500 font-semibold text-slate-900"
                  : "border-transparent text-slate-600 hover:text-orange-600"
              }`}
            >
              Trang chủ
            </button>
            <a
              href="#workflows"
              onClick={() => setPage("home")}
              className="text-slate-600 transition hover:text-orange-600"
            >
              Quy trình
            </a>
            <button
              type="button"
              onClick={() => {
                setPage("community");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={`border-b-2 pb-0.5 transition ${
                page === "community"
                  ? "border-orange-500 font-semibold text-slate-900"
                  : "border-transparent text-slate-600 hover:text-orange-600"
              }`}
            >
              Cộng đồng
            </button>
            <a
              href="#integrations"
              onClick={() => setPage("home")}
              className="text-slate-600 transition hover:text-orange-600"
            >
              Kết nối
            </a>
            <a
              href="#security"
              onClick={() => setPage("home")}
              className="text-slate-600 transition hover:text-orange-600"
            >
              Bảo mật
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <span className="hidden text-xs font-medium text-slate-500 sm:inline">
              Tiếng Việt
            </span>
            <button
              type="button"
              onClick={onRegister}
              className="rounded-full bg-slate-900 px-4 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-orange-600"
            >
              Đăng ký
            </button>
            <button
              type="button"
              onClick={onLogin}
              className="text-xs font-bold text-slate-700 transition hover:text-orange-600"
            >
              Đăng nhập
            </button>
          </div>
        </div>
      </header>

      {page === "community" ? (
        <main className="mx-auto max-w-6xl px-5 py-14">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-bold text-orange-700">
                <img src="/logo.png" alt="VisionCleanse" className="h-4 w-4 rounded-sm object-contain" />
                Chế độ chỉ xem (Khách)
              </span>
              <h1 className="mt-3 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
                Cộng đồng VisionCleanse
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-500">
                Bạn đang xem nội dung công khai. Đăng nhập hoặc đăng ký để đăng bài, chia sẻ dataset,
                lưu mục yêu thích hoặc chỉnh sửa.
              </p>
            </div>
            <button
              type="button"
              onClick={onLogin}
              className="inline-flex items-center gap-2 rounded-full bg-orange-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700"
            >
              Đăng nhập để tương tác
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Read-only empty state for public datasets */}
          <div className="mb-10 flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-14 text-center">
            <img src="/logo.png" alt="VisionCleanse" className="mb-3 h-12 w-12 rounded-2xl object-contain opacity-90" />
            <h2 className="text-lg font-bold text-slate-900">Chưa có dataset cộng đồng công khai</h2>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Khi thành viên đăng tải dataset thật, chúng sẽ xuất hiện tại đây ở chế độ chỉ đọc cho khách.
            </p>
          </div>

          {/* Read-only presets */}
          <div>
            <h2 className="mb-4 text-xl font-extrabold text-slate-900">
              Preset cấu hình làm sạch tham khảo
            </h2>
            <div className="grid gap-4 md:grid-cols-3">
              {[
                {
                  tag: "Phổ biến",
                  title: "Ảnh thực địa (YOLO)",
                  desc: "pHash ≤ 10 · dHash ≤ 10 · near_mode=OR · bật kiểm tra sức khỏe nhãn YOLO.",
                },
                {
                  tag: "Video",
                  title: "Cắt frame từ video",
                  desc: "pHash ≤ 6 · dHash ≤ 8 · near_mode=AND · tránh gộp nhầm frame liên tiếp.",
                },
                {
                  tag: "Chặt chẽ",
                  title: "Dataset y tế / cùng bố cục",
                  desc: "near_mode=AND · ngưỡng chặt · ưu tiên giữ nguyên xung đột nhãn để rà soát tay.",
                },
              ].map((preset) => (
                <div
                  key={preset.title}
                  className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs transition duration-300 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-100/70"
                >
                  <span className="inline-block rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-bold text-orange-700">
                    {preset.tag}
                  </span>
                  <h3 className="mt-3 text-base font-bold text-slate-900">{preset.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{preset.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </main>
      ) : (
        <>
      {/* 1. Hero Section */}
      <section id="top" className="relative z-10 overflow-hidden px-5 pb-20 pt-16 sm:pt-24">
        <div className="pointer-events-none absolute left-1/2 top-16 -z-10 h-96 w-[640px] -translate-x-1/2 rounded-full bg-gradient-to-r from-orange-100 via-amber-100 to-orange-50 blur-3xl" />

        <div className="mx-auto max-w-4xl text-center">
          <h1 className="flex flex-wrap items-center justify-center gap-2 text-5xl font-black tracking-tight text-slate-900 sm:text-7xl">
            <span>Visi</span>
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-600 to-amber-400 text-white shadow-lg transition duration-300 hover:rotate-6 hover:scale-110 sm:h-16 sm:w-16">
              <HeroBadgeIcon className="h-7 w-7 sm:h-9 sm:w-9" />
            </span>
            <span>nCleanse</span>
          </h1>

          <p className="mt-5 text-xl font-bold text-slate-800 sm:text-2xl">
            Từ dataset lộn xộn đến dữ liệu sạch sẵn sàng huấn luyện.
          </p>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-slate-500 sm:text-base">
            Phát hiện ảnh trùng lặp (MD5, pHash, dHash), ngăn rò rỉ train/val/test, kiểm tra sức
            khỏe dataset YOLO/COCO và quản lý quarantine an toàn trên một giao diện duy nhất.
          </p>

          <div className="mt-8 flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={onRegister}
              className="inline-flex items-center gap-2 rounded-full bg-orange-600 px-8 py-3.5 text-sm font-bold text-white shadow-md shadow-orange-500/20 transition hover:bg-orange-700"
            >
              Bắt đầu miễn phí
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onLogin}
              className="text-xs font-semibold text-slate-600 underline decoration-slate-300 underline-offset-4 transition hover:text-orange-600"
            >
              Đã có tài khoản? Đăng nhập ngay
            </button>
          </div>
        </div>

        {/* App UI Preview Mockup (macOS window chrome) */}
        <ScrollReveal delay={120}>
        <div className="mx-auto mt-14 max-w-5xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-200/70 transition duration-300 hover:-translate-y-1 hover:border-orange-200 hover:shadow-orange-200/60">
          <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3">
            <span className="h-3 w-3 rounded-full bg-red-400" />
            <span className="h-3 w-3 rounded-full bg-amber-400" />
            <span className="h-3 w-3 rounded-full bg-emerald-400" />
            <span className="ml-3 text-xs font-medium text-slate-400">
              VisionCleanse Workspace — Dry-run Mode
            </span>
          </div>

          <div className="grid min-h-[300px] md:grid-cols-[200px_1fr]">
            <div className="hidden border-r border-slate-100 bg-slate-50/50 p-4 text-left text-xs md:block">
              <div className="mb-3 flex items-center gap-2 font-bold text-orange-600">
                <img src="/logo.png" alt="VisionCleanse" className="h-5 w-5 rounded-md object-contain" />
                <span>VisionCleanse</span>
              </div>
              <div className="space-y-1.5 text-slate-600">
                <div className="rounded-lg bg-orange-50 px-2.5 py-1.5 font-semibold text-orange-700">
                  Upload dataset
                </div>
                <div className="px-2.5 py-1.5">Dataset của tôi</div>
                <div className="px-2.5 py-1.5">Your Work</div>
                <div className="px-2.5 py-1.5">Cộng đồng</div>
                <div className="px-2.5 py-1.5">Đã lưu</div>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center p-8 text-center">
              <h3 className="text-xl font-extrabold text-slate-900">
                Làm sạch dữ liệu, chuẩn hóa mô hình
              </h3>
              <div className="mt-4 inline-flex rounded-full bg-slate-100 p-1 text-xs font-bold">
                <span className="rounded-full bg-slate-900 px-4 py-1 text-white">Dry-run</span>
                <span className="px-4 py-1 text-slate-500">Quarantine</span>
              </div>
              <div className="mt-6 w-full max-w-md rounded-2xl border-2 border-dashed border-orange-300 bg-orange-50/40 p-6">
                <FileArchive className="mx-auto mb-2 h-8 w-8 text-orange-600" />
                <p className="text-xs font-bold text-slate-800">
                  Import file dataset .zip (Classic hoặc YOLO)
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Chống Zip-Slip · Kiểm tra MD5 + pHash + dHash tự động
                </p>
              </div>
            </div>
          </div>
        </div>
        </ScrollReveal>
      </section>

      {/* 2. Workflows Section */}
      <section id="workflows" className="relative z-10 mx-auto max-w-6xl px-5 py-20">
        <ScrollReveal>
        <div className="grid gap-6 md:grid-cols-2 md:items-end">
          <div>
            <span className="text-xs font-extrabold uppercase tracking-widest text-orange-600">
              Quy trình làm sạch
            </span>
            <h2 className="mt-2 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
              Trợ thủ chuẩn bị dataset của bạn
            </h2>
          </div>
          <p className="text-sm leading-relaxed text-slate-500">
            Chỉ cần tải file .zip lên. VisionCleanse tự nhận diện bố cục, tính hash, nhóm ảnh trùng
            lặp, kiểm tra sức khỏe nhãn và giữ toàn bộ kết quả sẵn sàng để bạn duyệt lại.
          </p>
        </div>
        </ScrollReveal>

        {/* Pill tabs */}
        <ScrollReveal delay={100}>
        <div className="mt-8 flex flex-wrap gap-2">
          {WORKFLOW_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-full px-5 py-2 text-xs font-bold transition ${
                activeTab === t.id
                  ? "border border-orange-500 bg-orange-50 text-orange-700"
                  : "border border-slate-200 bg-white text-slate-600 hover:border-orange-300"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Feature Card */}
        <div className="mt-6 grid gap-8 rounded-3xl bg-slate-50 p-8 sm:p-10 lg:grid-cols-2 lg:items-center">
          <div>
            <h3 className="text-2xl font-black text-slate-900">{currentWf.heading}</h3>
            <p className="mt-2 text-sm font-semibold text-orange-600">{currentWf.subheading}</p>
            <p className="mt-4 text-sm leading-relaxed text-slate-600">{currentWf.body}</p>
            <ul className="mt-5 space-y-2">
              {currentWf.bullets.map((b) => (
                <li key={b} className="flex items-center gap-2 text-sm text-slate-700">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-orange-600" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={onRegister}
              className="mt-7 inline-flex items-center gap-2 rounded-full bg-slate-900 px-6 py-2.5 text-xs font-bold text-white transition hover:bg-orange-600"
            >
              Dùng thử ngay
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="relative flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
            <img
              src="/logo.png"
              alt="VisionCleanse"
              className="pointer-events-none absolute right-4 top-4 h-7 w-7 rounded-md object-contain opacity-75"
            />
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-400 text-white shadow-md">
              <CurrentWfIcon className="h-8 w-8" />
            </div>
            <p className="text-base font-extrabold text-slate-900">{currentWf.label}</p>
            <p className="mt-1 max-w-xs text-center text-xs text-slate-500">
              Xuất báo cáo `report.json`, `report.html`, `conflict_report.csv` và 25 biểu đồ PNG.
            </p>
          </div>
        </div>
        </ScrollReveal>
      </section>

      {/* Math Formulas Showcase Section */}
      <section id="formulas" className="relative z-10 mx-auto max-w-6xl px-5 py-20">
        <ScrollReveal>
          <div className="mb-10 grid gap-6 md:grid-cols-2 md:items-end">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-widest text-orange-600">
                Cơ sở toán học
              </span>
              <h2 className="mt-2 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
                Công thức cốt lõi trong Xử lý ảnh
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-slate-500">
              Trình bày rõ ràng các phép biến đổi và thước đo khoảng cách dùng trực tiếp trong lõi
              VisionCleanse (tự cài đặt bằng Pillow và NumPy).
            </p>
          </div>
        </ScrollReveal>

        <div className="grid gap-5 md:grid-cols-2">
          {/* Formula 1: Hamming Distance */}
          <ScrollReveal delay={60}>
            <div className="group h-full rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-xs transition duration-300 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-100/70">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">1. Khoảng cách Hamming</h3>
                <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold text-orange-700">
                  So khớp hash
                </span>
              </div>
              <div
                className="flex min-h-[78px] items-center justify-center overflow-x-auto rounded-xl border border-orange-100 bg-orange-50/45 px-4 py-4 text-base text-slate-900 sm:text-lg"
                style={{ fontFamily: "'Cambria Math', 'STIX Two Math', Georgia, serif" }}
              >
                <span className="whitespace-nowrap">
                  <i>d</i>
                  <sub className="text-[11px]">H</sub>(<i>h</i>
                  <sub className="text-[11px]">1</sub>, <i>h</i>
                  <sub className="text-[11px]">2</sub>) ={" "}
                  <span className="inline-flex flex-col items-center px-1 align-middle leading-none">
                    <span className="text-[10px]">63</span>
                    <span className="text-xl leading-none">∑</span>
                    <span className="text-[10px]"><i>i</i>=0</span>
                  </span>{" "}
                  (<i>h</i>
                  <sub className="text-[11px]">1</sub>[<i>i</i>] ⊕ <i>h</i>
                  <sub className="text-[11px]">2</sub>[<i>i</i>]) ≤ <i>τ</i>
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                Đếm số bit khác nhau giữa hai chuỗi băm 64-bit bằng phép <b className="text-slate-700">XOR (⊕)</b>; hai ảnh được xem là gần giống khi nhỏ hơn hoặc bằng ngưỡng <i>τ</i>.
              </p>
            </div>
          </ScrollReveal>

          {/* Formula 2: 2D DCT-II */}
          <ScrollReveal delay={140}>
            <div className="group h-full rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-xs transition duration-300 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-100/70">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">2. Biến đổi DCT-II (pHash)</h3>
                <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold text-orange-700">
                  Miền tần số
                </span>
              </div>
              <div
                className="flex min-h-[78px] items-center justify-center overflow-x-auto rounded-xl border border-orange-100 bg-orange-50/45 px-4 py-4 text-sm text-slate-900 sm:text-base"
                style={{ fontFamily: "'Cambria Math', 'STIX Two Math', Georgia, serif" }}
              >
                <span className="whitespace-nowrap">
                  <i>F</i>(<i>u</i>, <i>v</i>) = <i>C</i>(<i>u</i>)<i>C</i>(<i>v</i>) ·{" "}
                  <span className="inline-flex flex-col items-center px-0.5 align-middle leading-none">
                    <span className="text-[9px]"><i>N</i>−1</span>
                    <span className="text-lg leading-none">∑</span>
                    <span className="text-[9px]"><i>x</i>=0</span>
                  </span>
                  <span className="inline-flex flex-col items-center px-0.5 align-middle leading-none">
                    <span className="text-[9px]"><i>N</i>−1</span>
                    <span className="text-lg leading-none">∑</span>
                    <span className="text-[9px]"><i>y</i>=0</span>
                  </span>{" "}
                  <i>f</i>(<i>x</i>, <i>y</i>) cos
                  <span className="inline-flex flex-col items-center px-1 align-middle text-[11px] leading-tight">
                    <span className="border-b border-slate-700 px-0.5">
                      <i>π</i>(2<i>x</i>+1)<i>u</i>
                    </span>
                    <span>2<i>N</i></span>
                  </span>
                  cos
                  <span className="inline-flex flex-col items-center px-1 align-middle text-[11px] leading-tight">
                    <span className="border-b border-slate-700 px-0.5">
                      <i>π</i>(2<i>y</i>+1)<i>v</i>
                    </span>
                    <span>2<i>N</i></span>
                  </span>
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                Chuyển ảnh xám 32×32 sang miền tần số, giữ lại khối tần số thấp 8×8 để tạo mã pHash bền với nén JPEG và resize.
              </p>
            </div>
          </ScrollReveal>

          {/* Formula 3: dHash Gradient */}
          <ScrollReveal delay={200}>
            <div className="group h-full rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-xs transition duration-300 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-100/70">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">3. Gradient ngang (dHash)</h3>
                <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold text-orange-700">
                  Cấu trúc biên
                </span>
              </div>
              <div
                className="flex min-h-[78px] items-center justify-center overflow-x-auto rounded-xl border border-orange-100 bg-orange-50/45 px-4 py-4 text-base text-slate-900 sm:text-lg"
                style={{ fontFamily: "'Cambria Math', 'STIX Two Math', Georgia, serif" }}
              >
                <span className="whitespace-nowrap">
                  <i>b</i>
                  <sub className="text-[11px]"><i>i</i>,<i>j</i></sub> ={" "}
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-2xl font-light text-slate-500">{"{"}</span>
                    <span className="flex flex-col text-left text-xs leading-snug sm:text-sm">
                      <span>
                        1, &nbsp;khi &nbsp;<i>I</i>(<i>i</i>, <i>j</i>) &gt; <i>I</i>(<i>i</i>, <i>j</i>+1)
                      </span>
                      <span>0, &nbsp;trường hợp còn lại</span>
                    </span>
                  </span>
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                Thu nhỏ ảnh về 9×8 và so sánh mức sáng từng cặp điểm ảnh kề nhau theo chiều ngang để tạo chuỗi nhị phân 64-bit.
              </p>
            </div>
          </ScrollReveal>

          {/* Formula 4: Near-duplicate rule */}
          <ScrollReveal delay={260}>
            <div className="group h-full rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-xs transition duration-300 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-100/70">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">4. Quy tắc kết luận trùng gần đúng</h3>
                <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold text-orange-700">
                  OR / AND
                </span>
              </div>
              <div
                className="flex min-h-[78px] flex-col items-center justify-center gap-1.5 overflow-x-auto rounded-xl border border-orange-100 bg-orange-50/45 px-4 py-4 text-sm text-slate-900 sm:text-base"
                style={{ fontFamily: "'Cambria Math', 'STIX Two Math', Georgia, serif" }}
              >
                <span className="whitespace-nowrap">
                  <b className="mr-1.5 font-sans text-[11px] uppercase text-orange-600">OR:</b>
                  <i>dup</i>(<i>A</i>, <i>B</i>) ⇔ (<i>d</i>
                  <sub className="text-[10px]">pHash</sub> ≤ <i>τ</i>
                  <sub className="text-[10px]"><i>p</i></sub>) ∨ (<i>d</i>
                  <sub className="text-[10px]">dHash</sub> ≤ <i>τ</i>
                  <sub className="text-[10px]"><i>d</i></sub>)
                </span>
                <span className="whitespace-nowrap">
                  <b className="mr-1.5 font-sans text-[11px] uppercase text-orange-600">AND:</b>
                  <i>dup</i>(<i>A</i>, <i>B</i>) ⇔ (<i>d</i>
                  <sub className="text-[10px]">pHash</sub> ≤ <i>τ</i>
                  <sub className="text-[10px]"><i>p</i></sub>) ∧ (<i>d</i>
                  <sub className="text-[10px]">dHash</sub> ≤ <i>τ</i>
                  <sub className="text-[10px]"><i>d</i></sub>)
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                Ưu tiên giữ split theo thứ tự <b className="text-slate-700">test ≻ val ≻ train</b> để chống rò rỉ dữ liệu đánh giá.
              </p>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* 3. Integrations Marquee */}
      <section id="integrations" className="relative z-10 overflow-hidden border-y border-slate-100 bg-slate-50/75 py-20 backdrop-blur-[1px]">
        <ScrollReveal>
        <div className="mx-auto max-w-3xl px-5 text-center">
          <h2 className="text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
            Một không gian. Kết nối mọi công cụ.
          </h2>
          <p className="mt-3 text-sm text-slate-500 sm:text-base">
            Tương thích mượt với định dạng dữ liệu, thư viện xử lý ảnh và nền tảng huấn luyện phổ biến.
          </p>
        </div>
        </ScrollReveal>

        <ScrollReveal delay={140}>
        <div className="mt-12 overflow-hidden">
          <div className="animate-marquee gap-4">
            {[...INTEGRATIONS, ...INTEGRATIONS].map((name, i) => (
              <div
                key={`${name}-${i}`}
                className="flex shrink-0 cursor-default items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-7 py-4 text-sm font-bold text-slate-800 shadow-xs transition duration-200 hover:-translate-y-1 hover:border-orange-300 hover:text-orange-600 hover:shadow-md hover:shadow-orange-100/80"
              >
                <Database className="h-4 w-4 text-orange-600" />
                <span>{name}</span>
              </div>
            ))}
          </div>
        </div>
        </ScrollReveal>
      </section>

      {/* 4. Security Section */}
      <section id="security" className="relative z-10 mx-auto max-w-6xl px-5 py-20">
        <ScrollReveal>
        <div className="grid gap-6 md:grid-cols-2 md:items-end">
          <div>
            <span className="text-xs font-extrabold uppercase tracking-widest text-orange-600">
              Bảo mật
            </span>
            <h2 className="mt-2 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
              An toàn &amp; Quyền riêng tư
            </h2>
          </div>
          <p className="text-sm leading-relaxed text-slate-500">
            Được thiết kế với nguyên tắc an toàn dữ liệu ngay từ lõi: không xóa cứng, kiểm soát truy
            cập theo vai trò và giới hạn tần suất request.
          </p>
        </div>
        </ScrollReveal>

        <div className="mt-8 grid gap-6 rounded-3xl bg-slate-50 p-6 sm:p-8 md:grid-cols-2">
          <ScrollReveal delay={80}>
          <div className="group h-full rounded-2xl border border-slate-200 bg-white p-7 shadow-xs transition duration-300 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-100/70">
            <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-orange-50 text-orange-600 transition duration-300 group-hover:scale-110 group-hover:bg-orange-600 group-hover:text-white">
              <Lock className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Bảo vệ file &amp; chống Path Traversal</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Kiểm tra phạm vi thư mục nghiêm ngặt, chặn Zip-Slip khi giải nén file .zip, mặc định
              chạy Dry-run và lưu manifest.json để hoàn tác bất kỳ lúc nào.
            </p>
          </div>
          </ScrollReveal>

          <ScrollReveal delay={180}>
          <div className="group h-full rounded-2xl border border-slate-200 bg-white p-7 shadow-xs transition duration-300 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-100/70">
            <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-orange-50 text-orange-600 transition duration-300 group-hover:scale-110 group-hover:bg-orange-600 group-hover:text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Xác thực &amp; Phân quyền RBAC</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Mật khẩu băm scrypt kèm salt ngẫu nhiên, session token lưu hash SHA-256, Rate Limiting
              chống brute-force và kiểm soát quyền sở hữu chống BOLA/IDOR.
            </p>
          </div>
          </ScrollReveal>
        </div>
      </section>

      {/* 5. CTA Section */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 pb-20 text-center">
        <ScrollReveal>
        <span className="text-xs font-extrabold uppercase tracking-widest text-orange-600">
          Bắt đầu ngay
        </span>
        <h2 className="mt-2 text-3xl font-black tracking-tight text-slate-900 sm:text-4xl">
          Dọn dataset nhanh hơn. Huấn luyện chuẩn hơn.
        </h2>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={onRegister}
            className="rounded-full bg-orange-600 px-8 py-3 text-sm font-bold text-white shadow-md transition hover:bg-orange-700"
          >
            Tạo tài khoản miễn phí
          </button>
          <button
            type="button"
            onClick={onLogin}
            className="rounded-full border border-slate-300 bg-white px-8 py-3 text-sm font-bold text-slate-800 transition hover:border-orange-400 hover:text-orange-600"
          >
            Đăng nhập
          </button>
        </div>
        </ScrollReveal>
      </section>
        </>
      )}

      {/* 6. Dark Footer with Giant Watermark */}
      <footer className="relative z-10 overflow-hidden bg-slate-950 px-5 pt-16 text-slate-400">
        <div className="mx-auto grid max-w-6xl gap-10 pb-12 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-white">
              Sản phẩm
            </h4>
            <ul className="space-y-2 text-xs">
              <li><a href="#top" className="hover:text-orange-400">Trang chủ</a></li>
              <li><a href="#workflows" className="hover:text-orange-400">Quy trình làm sạch</a></li>
              <li><a href="#integrations" className="hover:text-orange-400">Kết nối công cụ</a></li>
            </ul>
          </div>
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-white">
              Tài liệu
            </h4>
            <ul className="space-y-2 text-xs">
              <li><span>Hướng dẫn sử dụng</span></li>
              <li><span>Định dạng YOLO / COCO</span></li>
              <li><span>Dry-run &amp; Quarantine</span></li>
            </ul>
          </div>
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-white">
              Bảo mật
            </h4>
            <ul className="space-y-2 text-xs">
              <li><a href="#security" className="hover:text-orange-400">Phân quyền RBAC</a></li>
              <li><span>Rate Limiting</span></li>
              <li><span>Chính sách quyền riêng tư</span></li>
            </ul>
          </div>
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-white">
              Tài khoản
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <button type="button" onClick={onLogin} className="hover:text-orange-400">
                  Đăng nhập
                </button>
              </li>
              <li>
                <button type="button" onClick={onRegister} className="hover:text-orange-400">
                  Đăng ký miễn phí
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-6 text-xs text-slate-500">
          <div className="flex items-center gap-2.5">
            <img src="/logo.png" alt="VisionCleanse" className="h-7 w-7 rounded-lg object-contain" />
            <span>© 2026 VisionCleanse. Mã nguồn mở MIT — Làm sạch dataset Computer Vision.</span>
          </div>
          <span className="text-[11px] text-slate-600">Powered by VisionCleanse</span>
        </div>

        <div className="mx-auto mt-6 max-w-7xl select-none text-center text-[13vw] font-black leading-[0.82] tracking-tighter text-slate-900 sm:text-[11vw]">
          VISIONCLEANSE
        </div>
      </footer>
    </div>
  );
}
