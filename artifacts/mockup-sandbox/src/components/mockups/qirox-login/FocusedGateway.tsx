import React, { useState } from "react";
import { ArrowLeft, ArrowRight, AtSign, Fingerprint, KeyRound, LockKeyhole, Mail, MessageCircle, Phone, QrCode, ShieldCheck, Eye, EyeOff, X, Smartphone, Check } from "lucide-react";
import "./_group.css";

type SecondFactor = "authenticator" | "email" | "whatsapp" | "push" | "recovery";

const factors: { id: SecondFactor; ar: string; en: string; icon: React.ReactNode }[] = [
  { id: "authenticator", ar: "تطبيق المصادقة", en: "Authenticator app", icon: <KeyRound /> },
  { id: "email", ar: "البريد الإلكتروني", en: "Email", icon: <Mail /> },
  { id: "whatsapp", ar: "واتساب", en: "WhatsApp", icon: <MessageCircle /> },
  { id: "push", ar: "موافقة من الجهاز", en: "Push approval", icon: <Smartphone /> },
  { id: "recovery", ar: "رمز الاسترداد", en: "Recovery code", icon: <ShieldCheck /> },
];

export function FocusedGateway() {
  const [english, setEnglish] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [panel, setPanel] = useState<"none" | "phone" | "qr" | "register" | "factor">("none");
  const [selectedFactor, setSelectedFactor] = useState<SecondFactor>("authenticator");
  const [notice, setNotice] = useState("");
  const ar = !english;
  const dir = ar ? "rtl" : "ltr";
  const text = (arabic: string, englishText: string) => ar ? arabic : englishText;

  const demoNotice = (method: string) => setNotice(text(
    `معاينة فقط — لن يتم إرسال بيانات الدخول عبر ${method}.`,
    `Preview only — credentials will not be sent through ${method}.`
  ));

  return (
    <main className="qirox-login-preview qfg" dir={dir} lang={ar ? "ar" : "en"}>
      <style>{`
        .qfg {
          --qfg-blue: #176bd2; --qfg-ink: #13243a; --qfg-muted: #65758a;
          --qfg-border: #dce4ed; --qfg-paper: #fff; --qfg-wash: #f1f5f9;
          min-height: 100dvh; padding: clamp(16px, 3.6vw, 54px);
          background:
            radial-gradient(ellipse at 5% 7%, rgba(23,107,210,.08), transparent 34%),
            var(--qirox-off-white);
          color: var(--qfg-ink); font-family: "IBM Plex Sans Arabic", "Noto Sans Arabic", system-ui, sans-serif;
        }
        .qfg * { box-sizing: border-box; }
        .qfg button, .qfg input { font: inherit; }
        .qfg button { cursor: pointer; }
        .qfg button:focus-visible, .qfg input:focus-visible {
          outline: 3px solid rgba(23,107,210,.38); outline-offset: 3px;
        }
        .qfg-shell { width: min(1080px, 100%); margin: 0 auto; }
        .qfg-top { display:flex; align-items:center; justify-content:space-between; margin-bottom: clamp(24px, 5vh, 56px); }
        .qfg-brand { display:flex; align-items:center; gap:12px; }
        .qfg-mark { width:43px; height:43px; display:grid; place-items:center; border-radius:13px; background:#10233e; overflow:hidden; }
        .qfg-mark img { width:33px; height:33px; object-fit:contain; }
        .qfg-brand-name { font-family: system-ui, sans-serif; font-size:19px; font-weight:800; letter-spacing:.16em; color:#10233e; }
        .qfg-brand-caption { color:#7b8998; font-size:10px; letter-spacing:.13em; margin-top:2px; }
        .qfg-lang { border:1px solid var(--qfg-border); color:#52647a; background:rgba(255,255,255,.65); border-radius:999px; padding:9px 14px; font-size:12px; }
        .qfg-lang:hover { border-color:#9fb4ca; color:var(--qfg-ink); }
        .qfg-layout { display:grid; grid-template-columns:minmax(0, 1fr) 320px; align-items:start; gap:clamp(24px, 5vw, 68px); }
        .qfg-main { min-width:0; }
        .qfg-kicker { display:flex; align-items:center; gap:9px; color:#4d6683; font-size:12px; margin:0 0 10px; }
        .qfg-kicker:before { content:""; width:24px; height:1px; background:#78a0cf; }
        .qfg-title { font-size:clamp(29px, 4vw, 43px); line-height:1.22; letter-spacing:-.035em; color:#12243b; margin:0; font-weight:750; }
        .qfg-subtitle { margin:11px 0 27px; color:#6b7a8d; font-size:14px; line-height:1.8; }
        .qfg-card { background:rgba(255,255,255,.88); border:1px solid #e1e7ee; border-radius:20px; padding:clamp(20px, 3vw, 30px); box-shadow:0 18px 48px rgba(19,36,58,.055); }
        .qfg-form { display:grid; gap:15px; }
        .qfg-label { display:block; font-size:12px; font-weight:650; color:#3b4d63; margin-bottom:7px; }
        .qfg-input-wrap { position:relative; }
        .qfg-input { display:block; width:100%; height:48px; border:1px solid #d8e1ea; border-radius:10px; padding:0 14px; color:#14263d; background:#fbfcfd; font-size:14px; transition:border-color .18s, background .18s; }
        .qfg-input:focus { border-color:#5b96d8; background:#fff; outline:none; }
        .qfg-input::placeholder { color:#a0acb9; }
        .qfg-eye { position:absolute; inset-inline-end:8px; top:7px; border:0; background:transparent; color:#708096; height:34px; width:36px; display:grid; place-items:center; border-radius:7px; }
        .qfg-eye:hover { background:#edf3f8; }
        .qfg-eye svg { width:17px; height:17px; }
        .qfg-form-row { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-top:-2px; }
        .qfg-check { display:flex; align-items:center; gap:8px; color:#65758a; font-size:12px; }
        .qfg-check input { accent-color:#176bd2; }
        .qfg-text-btn { border:0; background:none; color:#176bd2; font-size:12px; padding:4px; }
        .qfg-text-btn:hover { text-decoration:underline; }
        .qfg-primary { border:0; width:100%; min-height:49px; border-radius:10px; color:#fff; background:#176bd2; font-weight:700; display:flex; align-items:center; justify-content:center; gap:10px; transition:background .18s, transform .18s; }
        .qfg-primary:hover { background:#105bb9; transform:translateY(-1px); }
        .qfg-primary svg { width:17px; height:17px; }
        .qfg-demo { border-inline-start:2px solid #9bbde0; background:#f2f7fc; color:#64768a; padding:9px 12px; font-size:11px; line-height:1.65; border-radius:5px 9px 9px 5px; }
        .qfg-divider { display:flex; align-items:center; gap:12px; color:#9aa6b3; font-size:11px; margin:21px 0 14px; }
        .qfg-divider:before,.qfg-divider:after { content:""; height:1px; background:#e7ebf0; flex:1; }
        .qfg-social { display:grid; grid-template-columns:repeat(3,1fr); gap:9px; }
        .qfg-social button { min-height:43px; border:1px solid #dce4ec; border-radius:9px; background:#fff; color:#36485c; font-size:12px; display:flex; align-items:center; justify-content:center; gap:8px; transition:background .16s,border-color .16s; }
        .qfg-social button:hover { background:#f4f8fc; border-color:#a9bfd5; }
        .qfg-social b { font-family:system-ui,sans-serif; font-size:15px; }
        .qfg-options { border-top:1px solid #edf0f4; margin-top:21px; padding-top:16px; }
        .qfg-options-head { font-size:11px; color:#7a899a; margin:0 0 11px; }
        .qfg-options-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
        .qfg-option { min-height:43px; display:flex; align-items:center; gap:9px; padding:8px 10px; border:1px solid #e0e7ee; border-radius:9px; background:#fff; color:#40536a; text-align:start; font-size:11px; }
        .qfg-option:hover { border-color:#9ab7d6; background:#f7faff; }
        .qfg-option svg { width:16px; height:16px; color:#3d75b2; flex:none; }
        .qfg-register { display:flex; justify-content:center; align-items:center; gap:5px; font-size:12px; color:#79889a; margin-top:18px; }
        .qfg-aside { padding-top:8px; }
        .qfg-aside-rule { height:1px; background:linear-gradient(to left, transparent, #cbd8e5 20%, #cbd8e5 80%, transparent); margin:0 0 22px; }
        .qfg-aside-label { color:#8090a1; font-size:10px; letter-spacing:.11em; margin-bottom:15px; }
        .qfg-aside-title { font-size:22px; line-height:1.55; font-weight:680; color:#1b304a; margin:0 0 12px; }
        .qfg-aside-copy { color:#758498; font-size:13px; line-height:1.9; margin:0; }
        .qfg-aside-art { margin-top:31px; height:155px; border-radius:16px; position:relative; overflow:hidden; background:linear-gradient(140deg,#e8f1fa,#f7f9fc 70%); border:1px solid #e1e9f0; }
        .qfg-aside-art:before { content:""; position:absolute; width:170px; height:170px; border:1px solid rgba(23,107,210,.18); border-radius:50%; inset-inline-start:50%; top:50%; transform:translate(-50%,-50%); }
        .qfg-aside-art:after { content:""; position:absolute; width:105px; height:105px; border:1px solid rgba(23,107,210,.25); border-radius:50%; inset-inline-start:50%; top:50%; transform:translate(-50%,-50%); }
        .qfg-art-core { position:absolute; inset-inline-start:50%; top:50%; transform:translate(-50%,-50%); width:54px; height:54px; border-radius:16px; background:#142c49; display:grid; place-items:center; box-shadow:0 8px 18px rgba(15,42,73,.15); z-index:1; }
        .qfg-art-core img { width:40px; height:40px; object-fit:contain; }
        .qfg-art-dot { position:absolute; width:8px; height:8px; border-radius:50%; background:#2d8b69; top:26px; inset-inline-end:28%; }
        .qfg-foot { color:#99a5b2; font-size:10px; margin-top:30px; display:flex; justify-content:space-between; gap:14px; }
        .qfg-notice { margin-top:13px; padding:10px 12px; color:#245f4b; background:#eef6f2; border:1px solid #d8e9e1; border-radius:9px; font-size:12px; }
        .qfg-overlay { position:fixed; inset:0; z-index:10; background:rgba(13,27,50,.38); display:grid; place-items:center; padding:18px; }
        .qfg-dialog { width:min(460px,100%); max-height:min(88dvh,720px); overflow:auto; border-radius:18px; padding:24px; background:#fff; box-shadow:0 24px 80px rgba(10,29,53,.22); }
        .qfg-dialog-head { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; }
        .qfg-dialog h2 { font-size:20px; margin:0 0 7px; color:#152b45; }
        .qfg-dialog p { color:#778699; font-size:13px; line-height:1.75; margin:0 0 19px; }
        .qfg-close { border:1px solid #e2e8ee; background:#fff; color:#617286; border-radius:8px; width:34px; height:34px; display:grid; place-items:center; }
        .qfg-close svg { width:17px; height:17px; }
        .qfg-factor-list { display:grid; gap:8px; margin:12px 0 17px; }
        .qfg-factor { display:flex; align-items:center; gap:11px; padding:12px; width:100%; text-align:start; border:1px solid #e1e8ef; background:#fff; border-radius:10px; color:#40536a; font-size:13px; }
        .qfg-factor.active { border-color:#70a3d7; background:#f1f7fd; color:#174d82; }
        .qfg-factor svg { width:17px; height:17px; }
        .qfg-factor .qfg-factor-check { margin-inline-start:auto; color:#287451; }
        .qfg-qr { height:190px; border:1px dashed #b9c9d8; background:repeating-linear-gradient(45deg,#f7fafc,#f7fafc 10px,#f2f6f9 10px,#f2f6f9 20px); border-radius:12px; display:grid; place-items:center; color:#315478; margin-bottom:14px; }
        .qfg-qr svg { width:70px; height:70px; stroke-width:1.2; }
        .qfg-modal-actions { display:flex; gap:9px; }
        .qfg-secondary { min-height:44px; flex:1; border:1px solid #dce4ec; border-radius:9px; background:#fff; color:#51647a; font-size:12px; }
        .qfg-secondary:hover { background:#f5f8fb; }
        @media (max-width: 820px) {
          .qfg { padding:22px; }
          .qfg-layout { grid-template-columns:minmax(0,1fr) 250px; gap:26px; }
          .qfg-aside-art { height:125px; }
        }
        @media (max-width: 680px) {
          .qfg { padding:18px 15px 22px; }
          .qfg-top { margin-bottom:28px; }
          .qfg-layout { display:block; }
          .qfg-aside { display:none; }
          .qfg-title { font-size:32px; }
          .qfg-subtitle { margin-bottom:20px; }
          .qfg-card { padding:20px 17px; border-radius:16px; }
          .qfg-options-grid { grid-template-columns:1fr 1fr; }
          .qfg-foot { margin-top:22px; }
        }
        @media (max-width: 390px) {
          .qfg-brand-caption { display:none; }
          .qfg-social { gap:6px; }
          .qfg-social button { gap:5px; font-size:11px; }
          .qfg-options-grid { grid-template-columns:1fr; }
        }
        @media (prefers-reduced-motion: reduce) {
          .qfg *, .qfg *:before, .qfg *:after { transition:none !important; animation:none !important; scroll-behavior:auto !important; }
        }
      `}</style>
      <div className="qfg-shell">
        <header className="qfg-top">
          <div className="qfg-brand" aria-label="QIROX">
            <span className="qfg-mark"><img src="/__mockup/images/qirox-icon-nobg.png" alt="" /></span>
            <span><span className="qfg-brand-name">QIROX</span><span className="qfg-brand-caption">{text("بوابة مساحة العمل", "WORKSPACE ACCESS")}</span></span>
          </div>
          <button className="qfg-lang" type="button" onClick={() => setEnglish(!english)} aria-label={text("Switch to English", "التبديل إلى العربية")}>
            {text("English", "العربية")}
          </button>
        </header>

        <div className="qfg-layout">
          <section className="qfg-main">
            <p className="qfg-kicker">{text("الدخول إلى مساحة عملك", "Sign in to your workspace")}</p>
            <h1 className="qfg-title">{text("مرحباً بعودتك", "Welcome back")}</h1>
            <p className="qfg-subtitle">{text("أدخل بياناتك للمتابعة إلى مساحة العمل المناسبة لك.", "Enter your details to continue to your workspace.")}</p>

            <div className="qfg-card">
              <form className="qfg-form" onSubmit={(event) => { event.preventDefault(); setPanel("factor"); setNotice(text("معاينة فقط — تم عرض خطوة التحقق دون إرسال بيانات.", "Preview only — the verification step is shown without sending data.")); }}>
                <div>
                  <label className="qfg-label" htmlFor="qfg-identity">{text("البريد الإلكتروني أو اسم المستخدم", "Email or username")}</label>
                  <div className="qfg-input-wrap">
                    <input className="qfg-input" id="qfg-identity" type="text" autoComplete="username" placeholder={text("name@company.com", "name@company.com")} />
                  </div>
                </div>
                <div>
                  <label className="qfg-label" htmlFor="qfg-password">{text("كلمة المرور", "Password")}</label>
                  <div className="qfg-input-wrap">
                    <input className="qfg-input" id="qfg-password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder="••••••••••" style={{ paddingInlineEnd: 48 }} />
                    <button type="button" className="qfg-eye" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? text("إخفاء كلمة المرور", "Hide password") : text("إظهار كلمة المرور", "Show password")}>{showPassword ? <EyeOff /> : <Eye />}</button>
                  </div>
                </div>
                <div className="qfg-form-row">
                  <label className="qfg-check"><input type="checkbox" />{text("تذكرني", "Remember me")}</label>
                  <button className="qfg-text-btn" type="button" onClick={() => setNotice(text("للمعاينة فقط — استخدم خيار الاسترداد أو تواصل مع مسؤول حسابك.", "Preview only — use recovery options or contact your account administrator."))}>{text("نسيت كلمة المرور؟", "Forgot password?")}</button>
                </div>
                <button className="qfg-primary" type="submit">{text("تسجيل الدخول", "Sign in")} {ar ? <ArrowLeft /> : <ArrowRight />}</button>
                <div className="qfg-demo">{text("معاينة تصميم فقط. لن تُرسل البيانات أو تُتحقق منها.", "Design preview only. No credentials are sent or verified.")}</div>
              </form>
              <div className="qfg-divider">{text("أو تابع باستخدام", "Or continue with")}</div>
              <div className="qfg-social" aria-label={text("طرق تسجيل الدخول البديلة", "Alternative sign-in methods")}>
                <button type="button" onClick={() => demoNotice("Google")}><b style={{ color: "#4285f4" }}>G</b>Google</button>
                <button type="button" onClick={() => demoNotice("GitHub")}><b>◈</b>GitHub</button>
                <button type="button" onClick={() => demoNotice("Apple")}><b>●</b>Apple</button>
              </div>

              <div className="qfg-options">
                <p className="qfg-options-head">{text("طرق دخول أخرى", "More ways to sign in")}</p>
                <div className="qfg-options-grid">
                  <button className="qfg-option" type="button" onClick={() => setPanel("qr")}><QrCode />{text("بطاقة الموظف · QR", "Employee QR badge")}</button>
                  <button className="qfg-option" type="button" onClick={() => setPanel("phone")}><Phone />{text("الهاتف أو واتساب", "Phone / WhatsApp OTP")}</button>
                  <button className="qfg-option" type="button" onClick={() => demoNotice("الدخول الحيوي")}><Fingerprint />{text("الدخول الحيوي", "Biometric sign-in")}</button>
                  <button className="qfg-option" type="button" onClick={() => demoNotice("رمز PIN السريع")}><LockKeyhole />{text("رمز PIN سريع", "Quick PIN")}</button>
                  <button className="qfg-option" type="button" onClick={() => setPanel("factor")}><ShieldCheck />{text("التحقق الإضافي", "Second-factor options")}</button>
                  <button className="qfg-option" type="button" onClick={() => setPanel("register")}><AtSign />{text("إنشاء حساب", "Create an account")}</button>
                </div>
              </div>
              {notice && <div className="qfg-notice" role="status">{notice}</div>}
              <div className="qfg-register">
                {text("لديك دعوة للانضمام؟", "Have an invitation?")}
                <button className="qfg-text-btn" type="button" onClick={() => setPanel("register")}>{text("ابدأ التسجيل", "Start registration")}</button>
              </div>
            </div>
            <footer className="qfg-foot"><span>QIROX · {text("مساحة عملك", "Your workspace")}</span><span>{text("العربية · English", "English · العربية")}</span></footer>
          </section>

          <aside className="qfg-aside" aria-label={text("معلومات عن بوابة الدخول", "About this access page")}>
            <div className="qfg-aside-rule" />
            <div className="qfg-aside-label">{text("مساحتك، بطريقتك", "YOUR WORKSPACE")}</div>
            <h2 className="qfg-aside-title">{text("طريق واضح إلى العمل الذي يهمك.", "A clear path to the work that matters.")}</h2>
            <p className="qfg-aside-copy">{text("تصل من هنا إلى مساحة العمل المخصصة لدورك — كمسؤول أو موظف أو عميل.", "Reach the workspace set for your role — as an administrator, employee, or client.")}</p>
            <div className="qfg-aside-art" aria-hidden="true"><span className="qfg-art-dot" /><span className="qfg-art-core"><img src="/__mockup/images/qirox-icon-nobg.png" alt="" /></span></div>
          </aside>
        </div>
      </div>

      {panel !== "none" && (
        <div className="qfg-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setPanel("none"); }}>
          <section className="qfg-dialog" role="dialog" aria-modal="true" aria-labelledby="qfg-dialog-title">
            <div className="qfg-dialog-head">
              <div>
                <h2 id="qfg-dialog-title">{panel === "factor" ? text("تحقق إضافي", "Second-factor verification") : panel === "phone" ? text("الدخول برقم الهاتف", "Sign in with phone") : panel === "qr" ? text("بطاقة الموظف", "Employee badge") : text("إنشاء حساب", "Create an account")}</h2>
                <p>{panel === "factor" ? text("اختر طريقة التحقق التي تريد معاينتها.", "Choose a verification method to preview.") : panel === "phone" ? text("أدخل رقم الهاتف لاختيار رمز لمرة واحدة. لن يتم الإرسال في هذه المعاينة.", "Enter a phone number to preview a one-time code. Nothing will be sent.") : panel === "qr" ? text("امسح رمز البطاقة من تطبيق QIROX في الاستخدام الفعلي.", "Scan the badge from the QIROX app in the live product.") : text("ابدأ بطلب دعوة من مسؤول مساحة العمل.", "Start by requesting an invitation from your workspace administrator.")}</p>
              </div>
              <button className="qfg-close" type="button" onClick={() => setPanel("none")} aria-label={text("إغلاق", "Close")}><X /></button>
            </div>
            {panel === "factor" && <>
              <div className="qfg-factor-list">{factors.map((factor) => <button key={factor.id} type="button" className={`qfg-factor ${selectedFactor === factor.id ? "active" : ""}`} onClick={() => setSelectedFactor(factor.id)}>{factor.icon}{text(factor.ar, factor.en)}{selectedFactor === factor.id && <Check className="qfg-factor-check" />}</button>)}</div>
              <div className="qfg-demo">{text("عرض محلي فقط — لن يتم إرسال رمز أو طلب موافقة.", "Local preview only — no code or approval request will be sent.")}</div>
            </>}
            {panel === "phone" && <>
              <label className="qfg-label" htmlFor="qfg-phone">{text("رقم الهاتف", "Phone number")}</label>
              <input className="qfg-input" id="qfg-phone" type="tel" inputMode="tel" placeholder="+966 5X XXX XXXX" />
              <div style={{ height: 12 }} />
              <div className="qfg-modal-actions"><button className="qfg-primary" type="button" onClick={() => setNotice(text("معاينة فقط — لم يتم إرسال رمز التحقق.", "Preview only — no verification code was sent."))}>{text("متابعة إلى رمز التحقق", "Continue to code")}</button></div>
              <div style={{ height: 13 }} /><div className="qfg-demo">{text("يمكن أن يصل رمز الدخول عبر الهاتف أو واتساب بحسب إعدادات الحساب.", "A sign-in code may arrive by phone or WhatsApp, depending on account settings.")}</div>
            </>}
            {panel === "qr" && <>
              <div className="qfg-qr"><QrCode /></div>
              <div className="qfg-demo">{text("هذه معاينة لواجهة المسح فقط — لا يوجد رمز صالح أو اتصال بالخدمة.", "Scanner preview only — no valid code or service connection.")}</div>
            </>}
            {panel === "register" && <>
              <label className="qfg-label" htmlFor="qfg-register-email">{text("البريد الإلكتروني", "Email address")}</label>
              <input className="qfg-input" id="qfg-register-email" type="email" placeholder="name@company.com" />
              <div style={{ height: 12 }} />
              <button className="qfg-primary" type="button" onClick={() => setNotice(text("معاينة فقط — اطلب دعوة من مسؤول مساحة العمل للمتابعة.", "Preview only — request an invitation from your workspace administrator to continue."))}>{text("طلب دعوة", "Request an invitation")}</button>
              <div style={{ height: 13 }} /><div className="qfg-demo">{text("تسجيل الموظفين والعملاء متاح عبر الدعوة المخصصة لهم.", "Employee and client registration is available through their invitation flow.")}</div>
            </>}
          </section>
        </div>
      )}
    </main>
  );
}

