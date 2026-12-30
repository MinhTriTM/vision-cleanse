import { useEffect } from "react";
import { FileText, X } from "lucide-react";

interface TermsModalProps {
  open: boolean;
  onClose: () => void;
  lang?: "vi" | "en";
}

export default function TermsModal({ open, onClose, lang = "vi" }: TermsModalProps) {
  const en = lang === "en";

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const sections = en
    ? [
        {
          title: "1. Acceptance of Terms",
          body: "By creating an account or using VisionCleanse, you agree to comply with these Terms of Use and applicable data protection laws.",
        },
        {
          title: "2. Dataset Ownership & Responsibility",
          body: "You retain full ownership of any datasets, images, or annotations you upload. You confirm that you have the legal right and license to process and share them.",
        },
        {
          title: "3. Safe Operations (Dry-run & Quarantine)",
          body: "VisionCleanse defaults to Dry-run mode to prevent accidental data loss. Always review duplicate groups and label conflicts before applying Quarantine actions.",
        },
        {
          title: "4. Community Standards & Acceptable Use",
          body: "Do not upload unlawful, harmful, or unauthorized content. Public datasets and presets may be moderated to keep the community safe and reliable.",
        },
        {
          title: "5. Security & Rate Limiting",
          body: "Do not attempt to bypass authentication, access controls, or API rate limits. Accounts violating security policies may be suspended.",
        },
      ]
    : [
        {
          title: "1. Chấp nhận điều khoản",
          body: "Khi tạo tài khoản hoặc sử dụng VisionCleanse, bạn đồng ý tuân thủ các Điều khoản sử dụng này và quy định pháp luật hiện hành về dữ liệu.",
        },
        {
          title: "2. Quyền sở hữu & Trách nhiệm dataset",
          body: "Bạn giữ toàn quyền sở hữu đối với mọi dataset, hình ảnh và nhãn tải lên. Bạn cam kết có quyền và giấy phép hợp pháp để xử lý hoặc chia sẻ dữ liệu đó.",
        },
        {
          title: "3. An toàn thao tác (Dry-run & Quarantine)",
          body: "VisionCleanse mặc định chạy chế độ Dry-run để tránh mất dữ liệu ngoài ý muốn. Người dùng cần tự rà soát nhóm trùng lặp và xung đột nhãn trước khi bấm Apply.",
        },
        {
          title: "4. Quy tắc Cộng đồng",
          body: "Không đăng tải nội dung vi phạm pháp luật, mã độc hoặc dữ liệu không được phép chia sẻ. Dataset và preset công khai có thể được kiểm duyệt khi cần thiết.",
        },
        {
          title: "5. Bảo mật & Giới hạn truy cập",
          body: "Nghiêm cấm hành vi vượt quyền truy cập, tấn công hoặc lạm dụng tần suất gọi API (Rate Limit). Tài khoản vi phạm có thể bị tạm khóa.",
        },
      ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={en ? "Terms of Use" : "Điều khoản sử dụng"}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400">
              <FileText className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {en ? "Terms of Use" : "Điều khoản sử dụng"}
              </h2>
              <p className="text-[11px] text-slate-400">
                {en ? "VisionCleanse · Updated 2026" : "VisionCleanse · Cập nhật 2026"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={en ? "Close" : "Đóng"}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4 text-sm text-slate-600 dark:text-slate-300">
          {sections.map((s) => (
            <div key={s.title}>
              <h3 className="font-bold text-slate-900 dark:text-white">{s.title}</h3>
              <p className="mt-1 leading-relaxed">{s.body}</p>
            </div>
          ))}
        </div>

        <div className="flex justify-end border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-orange-700"
          >
            {en ? "Close" : "Đã hiểu"}
          </button>
        </div>
      </div>
    </div>
  );
}
