import React, { useState } from "react";
import { X, Settings, ShieldCheck, Cpu, Sliders, Globe } from "lucide-react";

interface SettingsModalProps {
  isOpen: boolean;
  showReasoning: boolean;
  onShowReasoningChange: (value: boolean) => void;
  onClose: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  showReasoning,
  onShowReasoningChange,
  onClose,
  theme,
  onToggleTheme,
}) => {
  const [modelType, setModelType] = useState<"standard" | "pro">("pro");
  const [jurisdiction, setJurisdiction] = useState("VN");

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-xs animate-in fade-in">
      <div className="relative w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-6 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              <Settings className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Cài đặt hệ thống
              </h3>
              <p className="text-xs text-slate-400">
                Tùy chỉnh mô hình AI, kho dữ liệu và chế độ hiển thị
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-xs">
          {/* Theme setting */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">Giao diện</div>
              <div className="text-slate-400 text-[11px]">Chuyển đổi giữa chế độ sáng và tối</div>
            </div>
            <button
              onClick={onToggleTheme}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 font-semibold text-slate-700 dark:text-slate-200"
            >
              {theme === "light" ? "Giao diện sáng (Mặc định)" : "Giao diện tối"}
            </button>
          </div>

          {/* Model selection */}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5 text-slate-500" />
                  Mô hình lập luận pháp lý
                </div>
                <div className="text-slate-400 text-[11px]">Công cụ phân tích IRAC & đối chiếu điều khoản</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={() => setModelType("standard")}
                className={`p-2.5 rounded-lg border text-left transition-all ${
                  modelType === "standard"
                    ? "border-slate-900 bg-white dark:border-white dark:bg-slate-700 font-bold"
                    : "border-slate-200 dark:border-slate-700 text-slate-500"
                }`}
              >
                <div className="text-xs">Tiêu chuẩn (RAG Nhanh)</div>
                <div className="text-[10px] text-slate-400 font-normal">Tối ưu tốc độ phản hồi</div>
              </button>
              <button
                onClick={() => setModelType("pro")}
                className={`p-2.5 rounded-lg border text-left transition-all ${
                  modelType === "pro"
                    ? "border-slate-900 bg-white dark:border-white dark:bg-slate-700 font-bold"
                    : "border-slate-200 dark:border-slate-700 text-slate-500"
                }`}
              >
                <div className="text-xs text-amber-600 dark:text-amber-400">Chuyên sâu IRAC (Pro)</div>
                <div className="text-[10px] text-slate-400 font-normal">Phân tích đa bước & rủi ro</div>
              </button>
            </div>
          </div>

          {/* Jurisdiction */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-slate-500" />
                Khu vực tài phán
              </div>
              <div className="text-slate-400 text-[11px]">Kho quy phạm pháp luật áp dụng</div>
            </div>
            <select
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none"
            >
              <option value="VN">Việt Nam (VBQPPL)</option>
              <option value="INTL">Quốc tế (Công ước & Trọng tài)</option>
            </select>
          </div>

          {/* Auto IRAC Reasoning */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">
                Hiển thị tiến trình lập luận IRAC
              </div>
              <div className="text-slate-400 text-[11px]">
                Xem chi tiết các bước truy xuất và đối chiếu điều luật
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Hiển thị tiến trình lập luận IRAC"
              checked={showReasoning}
              onChange={(e) => onShowReasoningChange(e.target.checked)}
              className="h-4 w-4 rounded accent-slate-900 cursor-pointer"
            />
          </div>
        </div>

        <div className="mt-6 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors"
          >
            Lưu thay đổi
          </button>
        </div>
      </div>
    </div>
  );
};

