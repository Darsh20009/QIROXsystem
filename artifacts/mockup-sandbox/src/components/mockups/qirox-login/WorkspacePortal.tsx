import { useState } from "react";
import "./_group.css";

type Method = "password" | "phone" | "qr" | "register" | "quick";
type Factor = "authenticator" | "email" | "whatsapp" | "push" | "recovery";

const modules = ["لوحة التحكم", "إدارة المشاريع", "التقارير المالية", "العملاء والعقود", "الذكاء الاصطناعي"];
const factors: { id: Factor; ar: string; en: string; mark: string }[] = [
  { id: "authenticator", ar: "تطبيق المصادقة", en: "Authenticator app", mark: "01" },
  { id: "email", ar: "البريد الإلكتروني", en: "Email", mark: "02" },
  { id: "whatsapp", ar: "واتساب", en: "WhatsApp", mark: "03" },
  { id: "push", ar: "موافقة الإشعار", en: "Push approval", mark: "04" },
  { id: "recovery", ar: "رمز الاسترداد", en: "Recovery code", mark: "05" },
];

export function WorkspacePortal() {
  const [english, setEnglish] = useState(false);
  const [method, setMethod] = useState<Method>("password");
  const [factor, setFactor] = useState<Factor>("authenticator");
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState("");
  const [password, setPassword] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [factorCode, setFactorCode] = useState("");
  const [activeModule, setActiveModule] = useState(0);

  const copy = english
    ? {
        access: "Workspace access", subtitle: "Sign in to continue to your QIROX workspace.",
        identifier: "Email or username", password: "Password", remember: "Remember this device",
        submit: "Continue to workspace", forgot: "Forgot password?", other: "Other ways to access",
        social: "Continue with", phone: "Phone / WhatsApp code", qr: "Employee QR badge",
        quick: "Biometric or quick PIN", register: "Create an account", second: "Second-factor options",
        choose: "Choose a verification method", preview: "Preview only · no credentials are sent",
        demo: "Local preview", context: "Your work, in one place", contextSub: "A single entry point for every QIROX role.",
        moduleLabel: "WORKSPACE MODULES", account: "Role-based access", accountSub: "Administrator · Employee · Client",
        passwordHint: "Use your work account details", close: "Back to sign in", send: "Continue",
        phoneLabel: "Mobile number", codeLabel: "Verification code", pinLabel: "Quick PIN",
        qrTitle: "Scan your employee badge", qrSub: "Use the QIROX app to scan this preview code.",
        registerTitle: "Create your QIROX account", registerSub: "Choose the account type that applies to you.",
        employee: "Employee", client: "Client", administrator: "Administrator", factorTitle: "Additional verification",
        factorSub: "Select a second-factor method to preview its next step.", enterCode: "Enter code",
        localState: "This is a design preview. No authentication request was made.",
      }
    : {
        access: "الدخول إلى مساحة العمل", subtitle: "سجّل الدخول للمتابعة إلى مساحة QIROX الخاصة بك.",
        identifier: "البريد الإلكتروني أو اسم المستخدم", password: "كلمة المرور", remember: "تذكّر هذا الجهاز",
        submit: "المتابعة إلى مساحة العمل", forgot: "نسيت كلمة المرور؟", other: "طرق أخرى للدخول",
        social: "المتابعة باستخدام", phone: "رمز عبر الجوال / واتساب", qr: "بطاقة الموظف QR",
        quick: "بصمة أو رمز سريع", register: "إنشاء حساب", second: "خيارات التحقق الإضافي",
        choose: "اختر طريقة التحقق", preview: "معاينة فقط · لن تُرسل بيانات الدخول",
        demo: "معاينة محلية", context: "عملك، في مساحة واحدة", contextSub: "بوابة موحّدة لكل أدوار QIROX.",
        moduleLabel: "وحدات مساحة العمل", account: "دخول بحسب الدور", accountSub: "مسؤول · موظف · عميل",
        passwordHint: "استخدم بيانات حساب العمل", close: "العودة إلى الدخول", send: "متابعة",
        phoneLabel: "رقم الجوال", codeLabel: "رمز التحقق", pinLabel: "الرمز السريع",
        qrTitle: "امسح بطاقة الموظف", qrSub: "استخدم تطبيق QIROX لمسح رمز المعاينة هذا.",
        registerTitle: "إنشاء حساب QIROX", registerSub: "اختر نوع الحساب المناسب لك.",
        employee: "موظف", client: "عميل", administrator: "مسؤول", factorTitle: "تحقق إضافي",
        factorSub: "اختر طريقة التحقق الثنائي لمعاينة الخطوة التالية.", enterCode: "أدخل الرمز",
        localState: "هذه معاينة تصميم. لم يتم إرسال أي طلب مصادقة.",
      };

  const factorLabels = (item: (typeof factors)[number]) => english ? item.en : item.ar;
  const isRtl = !english;
  const selectMethod = (next: Method) => {
    setMethod(next);
    setNotice("");
  };
  const localAction = (message?: string) => {
    setNotice(message || copy.localState);
  };

  return (
    <main className="qirox-login-preview wp" dir={isRtl ? "rtl" : "ltr"}>
      <style>{`
        .wp { --wp-ink:#12243c; --wp-navy:#102744; --wp-blue:#246fcb; --wp-blue-deep:#1959a8; --wp-pale:#eaf2fb; --wp-paper:#fff; --wp-line:#dce4ed; --wp-muted:#68788b; --wp-green:#39745e; min-height:100dvh; padding:clamp(16px,3.5vw,48px); position:relative; overflow:hidden; }
        .wp:before { content:""; position:absolute; inset:0 0 auto; height:5px; background:linear-gradient(90deg,var(--wp-navy) 0 36%,var(--wp-blue) 36% 76%,#90b8e5 76%); }
        .wp button,.wp input { font:inherit; }
        .wp button { cursor:pointer; }
        .wp button:focus-visible,.wp input:focus-visible { outline:3px solid #78a9df; outline-offset:3px; }
        .wp-shell { max-width:1320px; min-height:calc(100dvh - 2 * clamp(16px,3.5vw,48px)); margin:auto; display:grid; grid-template-columns:minmax(0,1.04fr) minmax(390px,.86fr); gap:clamp(24px,5vw,76px); align-items:center; }
        .wp-context { min-width:0; padding:8px 0; }
        .wp-topline { display:flex; align-items:center; justify-content:space-between; margin-bottom:clamp(34px,6vh,64px); }
        .wp-brand { display:flex; align-items:center; gap:13px; }
        .wp-mark { width:42px; height:42px; object-fit:contain; border-radius:12px; background:var(--wp-navy); padding:5px; }
        .wp-wordmark { font:750 17px/1.1 ui-sans-serif,system-ui,sans-serif; letter-spacing:.18em; color:var(--wp-navy); }
        .wp-wordmark small { display:block; margin-top:4px; color:#718096; font-size:9px; letter-spacing:.17em; font-weight:650; }
        .wp-language { border:1px solid var(--wp-line); background:rgba(255,255,255,.68); color:var(--wp-ink); border-radius:999px; padding:8px 13px; font-size:12px; font-weight:700; transition:background .2s,transform .2s; }
        .wp-language:hover { background:#fff; transform:translateY(-1px); }
        .wp-eyebrow { color:var(--wp-blue-deep); font-size:11px; font-weight:800; letter-spacing:.13em; text-transform:uppercase; display:flex; align-items:center; gap:9px; }
        .wp-eyebrow:before { content:""; width:22px; height:1px; background:currentColor; }
        .wp-heading { margin:13px 0 10px; color:var(--wp-navy); font-size:clamp(29px,4vw,48px); letter-spacing:-.045em; line-height:1.2; font-weight:760; }
        .wp-context-sub { margin:0; color:var(--wp-muted); font-size:15px; line-height:1.8; }
        .wp-workspace { margin-top:clamp(28px,5vh,46px); border:1px solid #d5e0eb; border-radius:18px; overflow:hidden; background:var(--wp-paper); box-shadow:0 20px 60px rgba(17,42,72,.09); }
        .wp-windowbar { display:flex; align-items:center; gap:8px; padding:13px 17px; border-bottom:1px solid #e8edf2; background:#fbfcfe; color:#7b8ba0; font:11px ui-monospace,SFMono-Regular,monospace; }
        .wp-window-dots { display:flex; gap:4px; margin-inline-end:6px; }
        .wp-window-dots i { width:6px; height:6px; border-radius:50%; background:#cad5e1; display:block; }
        .wp-window-path { margin-inline-start:auto; direction:ltr; }
        .wp-product { display:grid; grid-template-columns: minmax(145px,.7fr) 1.3fr; min-height:264px; }
        .wp-module-list { padding:19px 13px; background:#f7f9fc; border-inline-end:1px solid #e7edf3; }
        .wp-mini-title { margin:0 7px 13px; color:#9aa7b5; font-size:9px; font-weight:800; letter-spacing:.12em; }
        .wp-module { border:0; background:transparent; width:100%; display:flex; align-items:center; gap:10px; text-align:start; color:#65768a; padding:10px 9px; margin-bottom:3px; border-radius:8px; font-size:12px; transition:background .2s,color .2s; }
        .wp-module:hover { background:#edf3fa; color:var(--wp-ink); }
        .wp-module.is-active { background:#e7f0fb; color:var(--wp-blue-deep); font-weight:750; }
        .wp-module-index { font:10px ui-monospace,monospace; opacity:.56; }
        .wp-module.is-active .wp-module-index { opacity:1; }
        .wp-workarea { padding:clamp(17px,3vw,26px); display:flex; flex-direction:column; }
        .wp-area-kicker { color:#8c9aab; font-size:10px; letter-spacing:.1em; font-weight:700; }
        .wp-area-title { color:var(--wp-navy); font-size:20px; margin:8px 0 6px; font-weight:750; }
        .wp-area-note { color:#79889a; font-size:12px; margin:0; line-height:1.7; }
        .wp-area-rule { height:1px; background:#e8edf2; margin:22px 0 15px; }
        .wp-context-row { display:flex; align-items:center; gap:10px; padding:10px 0; border-bottom:1px solid #eef1f5; color:#627287; font-size:12px; }
        .wp-context-row:last-child { border:0; }
        .wp-row-mark { width:7px; height:7px; border-radius:2px; background:#8aaed4; }
        .wp-row-mark.green { background:#76a891; }
        .wp-footer-context { margin-top:18px; display:flex; align-items:center; gap:10px; color:#526479; font-size:12px; }
        .wp-role-icon { width:34px; height:34px; border-radius:10px; display:grid; place-items:center; background:#e8eef5; color:var(--wp-navy); font-size:12px; font-weight:800; }
        .wp-role-text strong,.wp-role-text span { display:block; }
        .wp-role-text strong { color:var(--wp-ink); font-size:12px; }
        .wp-role-text span { margin-top:3px; color:#8491a0; font-size:10px; }
        .wp-login-wrap { min-width:0; }
        .wp-card { background:var(--wp-paper); border:1px solid #e0e7ee; border-radius:20px; padding:clamp(23px,3.2vw,38px); box-shadow:0 20px 64px rgba(17,42,72,.08); }
        .wp-card-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; }
        .wp-card h2 { margin:0; color:var(--wp-navy); font-size:23px; letter-spacing:-.025em; }
        .wp-card-sub { color:var(--wp-muted); font-size:13px; margin:8px 0 22px; line-height:1.7; }
        .wp-preview-pill { background:#f1f5f8; border:1px solid #e4eaf0; color:#778596; font-size:9px; font-weight:750; white-space:nowrap; padding:6px 8px; border-radius:6px; letter-spacing:.04em; }
        .wp-form { display:grid; gap:14px; }
        .wp-field-label { display:block; font-size:12px; color:#34465d; font-weight:700; margin-bottom:7px; }
        .wp-input-wrap { position:relative; }
        .wp-input { width:100%; min-height:45px; border:1px solid #d8e0e9; background:#fff; color:var(--wp-ink); border-radius:9px; padding:11px 13px; font-size:13px; transition:border .2s,box-shadow .2s; }
        .wp-input::placeholder { color:#a2adba; }
        .wp-input:focus { outline:none; border-color:#6d9ed4; box-shadow:0 0 0 3px rgba(36,111,203,.1); }
        .wp-eye { position:absolute; inset-inline-end:7px; top:7px; border:0; background:transparent; color:#708198; padding:6px 8px; border-radius:5px; font-size:11px; }
        .wp-inline { display:flex; justify-content:space-between; align-items:center; gap:12px; color:#64758a; font-size:11px; }
        .wp-check { display:flex; align-items:center; gap:7px; cursor:pointer; }
        .wp-check input { accent-color:var(--wp-blue); width:14px; height:14px; }
        .wp-text-button { background:none; border:0; padding:2px; color:var(--wp-blue-deep); font-size:11px; font-weight:700; }
        .wp-primary { width:100%; min-height:46px; border:1px solid var(--wp-blue); color:#fff; background:var(--wp-blue); border-radius:9px; font-size:13px; font-weight:750; transition:background .18s,transform .18s; }
        .wp-primary:hover { background:var(--wp-blue-deep); transform:translateY(-1px); }
        .wp-divider { display:flex; align-items:center; gap:11px; margin:20px 0 12px; color:#99a5b2; font-size:10px; }
        .wp-divider:before,.wp-divider:after { content:""; height:1px; flex:1; background:#e9edf2; }
        .wp-social { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
        .wp-social button,.wp-method-tile { border:1px solid #dfe6ed; background:#fff; border-radius:8px; min-height:40px; color:#374a61; font-size:11px; font-weight:700; transition:background .16s,border .16s,transform .16s; }
        .wp-social button:hover,.wp-method-tile:hover { background:#f5f8fb; border-color:#bacbdc; transform:translateY(-1px); }
        .wp-social button { display:flex; align-items:center; justify-content:center; gap:7px; }
        .wp-social-symbol { color:var(--wp-navy); font-size:13px; font-weight:850; }
        .wp-method-head { margin:21px 0 9px; color:#607187; font-size:11px; font-weight:750; }
        .wp-methods { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
        .wp-method-tile { min-height:42px; display:flex; align-items:center; gap:9px; text-align:start; padding:8px 10px; }
        .wp-method-tile:last-child:nth-child(odd) { grid-column:1/-1; }
        .wp-tile-symbol { width:22px; height:22px; border-radius:6px; display:grid; place-items:center; color:var(--wp-blue-deep); background:#edf4fc; font-size:10px; font-weight:850; flex:none; }
        .wp-factor-box { border-top:1px solid #edf0f4; margin-top:18px; padding-top:15px; }
        .wp-factor-box summary { list-style:none; display:flex; justify-content:space-between; align-items:center; cursor:pointer; color:#40536a; font-size:12px; font-weight:750; }
        .wp-factor-box summary::-webkit-details-marker { display:none; }
        .wp-factor-box summary:after { content:"+"; color:#6883a1; font-size:18px; font-weight:400; }
        .wp-factor-box[open] summary:after { content:"−"; }
        .wp-factor-sub { font-size:11px; color:#8491a0; margin:8px 0 11px; }
        .wp-factor-list { display:flex; flex-wrap:wrap; gap:6px; }
        .wp-factor-chip { border:1px solid #e0e7ee; border-radius:7px; background:#fff; padding:7px 9px; color:#617187; font-size:10px; }
        .wp-factor-chip[aria-pressed="true"] { border-color:#9bb9dc; background:#eff5fc; color:#1b5ca7; }
        .wp-notice { margin-top:13px; padding:10px 12px; background:#f0f5fa; border-inline-start:3px solid #6f9bc8; border-radius:5px; color:#53677e; font-size:11px; line-height:1.6; }
        .wp-method-panel { margin-top:13px; background:#f7f9fc; border:1px solid #e4eaf0; padding:15px; border-radius:10px; }
        .wp-method-panel h3 { margin:0 0 5px; font-size:13px; color:var(--wp-navy); }
        .wp-method-panel p { color:#6b7b8e; font-size:11px; line-height:1.7; margin:0 0 12px; }
        .wp-panel-actions { display:flex; gap:8px; margin-top:12px; }
        .wp-panel-actions button { flex:1; border:1px solid #dce4ec; background:#fff; border-radius:7px; padding:9px 8px; color:#52667e; font-size:11px; font-weight:700; }
        .wp-panel-actions button.selected { background:#eaf2fb; color:#1c5ca7; border-color:#9bb9dc; }
        .wp-qr { width:118px; aspect-ratio:1; margin:12px auto; padding:8px; background:#fff; border:1px solid #dfe6ed; display:grid; grid-template-columns:repeat(11,1fr); gap:2px; }
        .wp-qr i { background:#e7edf3; }
        .wp-qr i:nth-child(3n),.wp-qr i:nth-child(7n+1),.wp-qr i:nth-child(11n+4),.wp-qr i:nth-child(5n+2) { background:#16375c; }
        .wp-qr i:nth-child(11n+1),.wp-qr i:nth-child(11n+2),.wp-qr i:nth-child(11n+3),.wp-qr i:nth-child(11n+9),.wp-qr i:nth-child(11n+10),.wp-qr i:nth-child(11n+11) { background:#153656; }
        .wp-note-footer { color:#97a2af; font-size:10px; text-align:center; margin-top:14px; }
        .wp-bottomline { display:flex; justify-content:space-between; gap:14px; margin-top:16px; color:#95a0ad; font-size:10px; }
        .wp-bottomline span:last-child { direction:ltr; }
         @media (max-width:920px) {
           .wp-shell { grid-template-columns:minmax(0,.95fr) minmax(360px,1fr); gap:26px; }
           .wp-product { grid-template-columns:1fr; }
           .wp-module-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px; overflow:visible; border-inline-end:0; border-bottom:1px solid #e7edf3; padding:9px; }
           .wp-mini-title { display:none; }
           .wp-module { min-width:0; width:100%; white-space:normal; line-height:1.35; margin:0; padding:8px; font-size:10px; }
           .wp-module span:last-child { min-width:0; overflow-wrap:anywhere; }
           .wp-module-index { display:none; }
           .wp-workarea { min-height:190px; }
         }
         @media (max-width:700px) {
           .wp { padding:20px 16px 28px; }
           .wp-shell { display:flex; flex-direction:column; align-items:stretch; gap:24px; min-height:0; }
           .wp-topline { margin-bottom:25px; }
           .wp-context { padding:0; }
           .wp-heading { font-size:clamp(28px,8vw,38px); }
           .wp-context-sub { font-size:13px; }
           .wp-workspace { margin-top:22px; }
           .wp-product { grid-template-columns:1fr; min-height:0; }
           .wp-module-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; overflow:visible; border-inline-end:0; border-bottom:1px solid #e7edf3; padding:9px; }
           .wp-module { min-width:0; width:100%; margin:0; padding:8px; font-size:10px; white-space:normal; line-height:1.35; }
           .wp-module span:last-child { min-width:0; overflow-wrap:anywhere; }
           .wp-workarea { padding:16px; }
           .wp-area-rule { margin:15px 0 9px; }
           .wp-context-row { padding:8px 0; }
           .wp-login-wrap { width:100%; }
           .wp-card { padding:22px 18px; }
         }
        @media (max-width:390px) { .wp-social { gap:5px; } .wp-social button { font-size:10px; } .wp-methods { grid-template-columns:1fr; } .wp-method-tile:last-child:nth-child(odd) { grid-column:auto; } .wp-bottomline { flex-direction:column; } }
        @media (prefers-reduced-motion:reduce) { .wp *, .wp *:before, .wp *:after { scroll-behavior:auto!important; transition:none!important; animation:none!important; } }
      `}</style>
      <div className="wp-shell">
        <section className="wp-context" aria-label={copy.context}>
          <div className="wp-topline">
            <div className="wp-brand">
              <img className="wp-mark" src="/__mockup/images/qirox-icon-nobg.png" alt="QIROX" />
              <div className="wp-wordmark">QIROX<small>SYSTEMS FACTORY</small></div>
            </div>
            <button className="wp-language" type="button" onClick={() => setEnglish(!english)} aria-label={english ? "Switch to Arabic" : "Switch to English"}>
              {english ? "العربية" : "English"}
            </button>
          </div>
          <div className="wp-eyebrow">{copy.demo}</div>
          <h1 className="wp-heading">{copy.context}</h1>
          <p className="wp-context-sub">{copy.contextSub}</p>

          <div className="wp-workspace" aria-label={copy.moduleLabel}>
            <div className="wp-windowbar">
              <span className="wp-window-dots"><i /><i /><i /></span>
              <span>QIROX / {english ? "workspace" : "مساحة العمل"}</span>
              <span className="wp-window-path">workspace</span>
            </div>
            <div className="wp-product">
              <nav className="wp-module-list" aria-label={copy.moduleLabel}>
                <p className="wp-mini-title">{copy.moduleLabel}</p>
                {modules.map((item, index) => (
                  <button key={item} type="button" className={`wp-module ${activeModule === index ? "is-active" : ""}`} onClick={() => setActiveModule(index)} aria-current={activeModule === index ? "page" : undefined}>
                    <span className="wp-module-index">0{index + 1}</span><span>{english ? ["Dashboard", "Project management", "Financial reports", "Clients & contracts", "Artificial intelligence"][index] : item}</span>
                  </button>
                ))}
              </nav>
              <div className="wp-workarea">
                <div className="wp-area-kicker">{copy.moduleLabel}</div>
                <div className="wp-area-title">{english ? ["Dashboard", "Project management", "Financial reports", "Clients & contracts", "Artificial intelligence"][activeModule] : modules[activeModule]}</div>
                <p className="wp-area-note">{english ? "A focused workspace for everyday operations." : "مساحة مركّزة لمتابعة أعمالك اليومية."}</p>
                <div className="wp-area-rule" />
                <div className="wp-context-row"><i className="wp-row-mark" />{english ? "Workflows and records" : "سير العمل والسجلات"}</div>
                <div className="wp-context-row"><i className="wp-row-mark green" />{english ? "Tools for your role" : "أدوات بحسب صلاحية دورك"}</div>
              </div>
            </div>
          </div>
          <div className="wp-footer-context">
            <div className="wp-role-icon">Q</div>
            <div className="wp-role-text"><strong>{copy.account}</strong><span>{copy.accountSub}</span></div>
          </div>
        </section>

        <section className="wp-login-wrap" aria-label={copy.access}>
          <div className="wp-card">
            <div className="wp-card-head">
              <div><h2>{method === "register" ? copy.registerTitle : copy.access}</h2><p className="wp-card-sub">{method === "register" ? copy.registerSub : copy.subtitle}</p></div>
              <span className="wp-preview-pill">{copy.preview}</span>
            </div>

            {method === "password" || method === "register" ? (
              <>
                {method === "register" && <div className="wp-panel-actions" style={{ marginTop: 0, marginBottom: 14 }}><button type="button" onClick={() => localAction(copy.employee)}>{copy.employee}</button><button type="button" onClick={() => localAction(copy.client)}>{copy.client}</button><button type="button" onClick={() => localAction(copy.administrator)}>{copy.administrator}</button></div>}
                <form className="wp-form" onSubmit={(event) => { event.preventDefault(); localAction(); }}>
                  <label><span className="wp-field-label">{copy.identifier}</span><input className="wp-input" autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder={english ? "name@company.com" : "name@company.com"} /></label>
                  <label><span className="wp-field-label">{copy.password}</span><span className="wp-input-wrap"><input className="wp-input" type={showPassword ? "text" : "password"} autoComplete={method === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={copy.passwordHint} style={{ paddingInlineEnd: 64 }} /><button className="wp-eye" type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? (english ? "Hide password" : "إخفاء كلمة المرور") : (english ? "Show password" : "إظهار كلمة المرور")}>{showPassword ? (english ? "Hide" : "إخفاء") : (english ? "Show" : "إظهار")}</button></span></label>
                  {method !== "register" && <div className="wp-inline"><label className="wp-check"><input type="checkbox" />{copy.remember}</label><button className="wp-text-button" type="button" onClick={() => localAction()}>{copy.forgot}</button></div>}
                  <button className="wp-primary" type="submit">{method === "register" ? copy.register : copy.submit}</button>
                </form>
                <div className="wp-divider">{copy.social}</div>
                <div className="wp-social">
                  <button type="button" onClick={() => localAction()}><span className="wp-social-symbol">G</span>Google</button>
                  <button type="button" onClick={() => localAction()}><span className="wp-social-symbol">⌘</span>GitHub</button>
                  <button type="button" onClick={() => localAction()}><span className="wp-social-symbol">●</span>Apple</button>
                </div>
              </>
            ) : (
              <div className="wp-method-panel">
                {method === "phone" && <><h3>{copy.phone}</h3><p>{english ? "Enter the mobile number associated with your account." : "أدخل رقم الجوال المرتبط بحسابك."}</p><label><span className="wp-field-label">{copy.phoneLabel}</span><input className="wp-input" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+966 5X XXX XXXX" dir="ltr" /></label><div style={{ marginTop: 12 }}><label><span className="wp-field-label">{copy.codeLabel}</span><input className="wp-input" inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" /></label></div><button className="wp-primary" style={{ marginTop: 13 }} type="button" onClick={() => localAction()}>{copy.send}</button></>}
                {method === "qr" && <><h3>{copy.qrTitle}</h3><p>{copy.qrSub}</p><div className="wp-qr" aria-label="Decorative preview QR code">{Array.from({ length: 121 }, (_, i) => <i key={i} />)}</div><p style={{ textAlign: "center", marginBottom: 0 }}>{copy.preview}</p></>}
                {method === "quick" && <><h3>{copy.quick}</h3><p>{english ? "Choose a local preview option. Device capabilities are not being accessed." : "اختر خياراً لمعاينته محلياً. لن يتم الوصول إلى إمكانات الجهاز."}</p><div className="wp-panel-actions"><button type="button" onClick={() => localAction(english ? "Biometric preview selected. No device prompt was opened." : "تم اختيار معاينة البصمة. لم تُفتح نافذة للجهاز.")}>{english ? "Biometric" : "بصمة"}</button><button type="button" onClick={() => localAction(english ? "Quick PIN preview selected." : "تم اختيار معاينة الرمز السريع.")}>{english ? "Quick PIN" : "رمز سريع"}</button></div><label style={{ display: "block", marginTop: 13 }}><span className="wp-field-label">{copy.pinLabel}</span><input className="wp-input" inputMode="numeric" type="password" maxLength={8} value={pin} onChange={(event) => setPin(event.target.value)} placeholder="••••" /></label><button className="wp-primary" style={{ marginTop: 13 }} type="button" onClick={() => localAction()}>{copy.send}</button></>}
                <button className="wp-text-button" type="button" style={{ marginTop: 13 }} onClick={() => selectMethod("password")}>← {copy.close}</button>
              </div>
            )}

            {method !== "password" && (
              <div className="wp-methods" style={{ marginTop: 12 }}>
                <button className="wp-method-tile" type="button" onClick={() => selectMethod("password")}><span className="wp-tile-symbol">00</span>{english ? "Email / password" : "البريد / كلمة المرور"}</button>
                <button className="wp-method-tile" type="button" onClick={() => selectMethod("phone")}><span className="wp-tile-symbol">01</span>{copy.phone}</button>
                <button className="wp-method-tile" type="button" onClick={() => selectMethod("qr")}><span className="wp-tile-symbol">02</span>{copy.qr}</button>
                <button className="wp-method-tile" type="button" onClick={() => selectMethod("quick")}><span className="wp-tile-symbol">03</span>{copy.quick}</button>
                <button className="wp-method-tile" type="button" onClick={() => selectMethod("register")}><span className="wp-tile-symbol">04</span>{copy.register}</button>
              </div>
            )}

            {method === "password" && (
              <>
                <p className="wp-method-head">{copy.other}</p>
                <div className="wp-methods">
                  <button className="wp-method-tile" type="button" onClick={() => selectMethod("phone")}><span className="wp-tile-symbol">01</span>{copy.phone}</button>
                  <button className="wp-method-tile" type="button" onClick={() => selectMethod("qr")}><span className="wp-tile-symbol">02</span>{copy.qr}</button>
                  <button className="wp-method-tile" type="button" onClick={() => selectMethod("quick")}><span className="wp-tile-symbol">03</span>{copy.quick}</button>
                  <button className="wp-method-tile" type="button" onClick={() => selectMethod("register")}><span className="wp-tile-symbol">04</span>{copy.register}</button>
                </div>
                <details className="wp-factor-box">
                  <summary>{copy.second}</summary>
                  <p className="wp-factor-sub">{copy.factorSub}</p>
                  <div className="wp-factor-list">
                    {factors.map((item) => <button key={item.id} type="button" className="wp-factor-chip" aria-pressed={factor === item.id} onClick={() => { setFactor(item.id); setNotice(""); }}>{item.mark} · {factorLabels(item)}</button>)}
                  </div>
                  <div className="wp-method-panel" style={{ marginTop: 11 }}>
                    <h3>{factorLabels(factors.find((item) => item.id === factor)!)}</h3>
                    <p>{factor === "push" ? (english ? "Review an approval request in your registered device." : "راجع طلب الموافقة على جهازك المسجل.") : factor === "recovery" ? (english ? "Use one of your saved recovery codes." : "استخدم أحد رموز الاسترداد المحفوظة لديك.") : factor === "whatsapp" ? (english ? "A code can be delivered to your WhatsApp number." : "يمكن إرسال رمز إلى رقم واتساب الخاص بك.") : factor === "email" ? (english ? "A code can be delivered to your account email." : "يمكن إرسال رمز إلى بريد حسابك.") : (english ? "Enter the code from your authenticator app." : "أدخل الرمز الظاهر في تطبيق المصادقة.")}</p>
                    {factor !== "push" && <><label><span className="wp-field-label">{copy.enterCode}</span><input className="wp-input" value={factorCode} onChange={(event) => setFactorCode(event.target.value)} autoComplete="one-time-code" inputMode={factor === "recovery" ? "text" : "numeric"} placeholder="••••••" /></label><button className="wp-primary" style={{ marginTop: 11 }} type="button" onClick={() => localAction()}>{copy.send}</button></>}
                    {factor === "push" && <button className="wp-primary" type="button" onClick={() => localAction()}>{english ? "Preview approval" : "معاينة الموافقة"}</button>}
                  </div>
                </details>
              </>
            )}
            {notice && <div className="wp-notice" role="status">{notice}</div>}
            <div className="wp-note-footer">{copy.preview}</div>
          </div>
          <div className="wp-bottomline"><span>{english ? "QIROX workspace · Preview" : "مساحة QIROX · معاينة"}</span><span>QIROX / ACCESS</span></div>
        </section>
      </div>
    </main>
  );
}

export default WorkspacePortal;
