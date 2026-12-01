import "./QiroxLoadingScreen.css";

type QiroxLoadingScreenProps = {
  compact?: boolean;
};

export default function QiroxLoadingScreen({ compact = false }: QiroxLoadingScreenProps) {
  const isEnglish = typeof document !== "undefined" && document.documentElement.lang === "en";
  const loadingLabel = isEnglish ? "Preparing your workspace" : "جارٍ تجهيز مساحة العمل";

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-50/95 px-5 dark:bg-gray-950/95"
      aria-busy="true"
      aria-label={loadingLabel}
      role="status"
    >
      <div className={`qirox-loading-card ${compact ? "qirox-loading-card--compact" : ""}`}>
        <div className="qirox-loading-brand">
          <span className={`qirox-loading-mark ${compact ? "qirox-loading-mark--compact" : ""}`}>
            <span className="qirox-loading-ring" aria-hidden="true" />
            <img src="/qirox-icon-nobg.png" alt="" draggable={false} />
          </span>
          <span className="qirox-loading-wordmark">
            <strong>QIROX</strong>
            <small>WORKSPACE</small>
          </span>
        </div>
        <p className="qirox-loading-label">{loadingLabel}</p>
        <div className="qirox-loading-rail" aria-hidden="true">
          <span />
        </div>
        <span className="sr-only" aria-live="polite">{loadingLabel}</span>
      </div>
    </div>
  );
}
