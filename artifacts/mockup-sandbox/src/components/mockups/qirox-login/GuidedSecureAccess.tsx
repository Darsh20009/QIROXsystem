import { useState } from "react";
import {
  ArrowLeft, ArrowRight, BadgeCheck, Fingerprint, KeyRound, Mail, ShieldCheck,
  Smartphone, UserRound, QrCode, LockKeyhole, ChevronDown, Globe2,
  MessageCircle, Bell, RotateCcw,
} from "lucide-react";
import "./_group.css";

type AccessMethod = "password" | "google" | "github" | "apple" | "qr" | "phone" | "bio" | "pin" | "register";
type Factor = "totp" | "email" | "whatsapp" | "push" | "recovery";

export function GuidedSecureAccess() {
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const [method, setMethod] = useState<AccessMethod>("password");
  const [factor, setFactor] = useState<Factor | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<"employee" | "admin" | "client">("employee");
  const ar = language === "ar";
  const copy = ar ? {
    eyebrow: "بوابة الوصول إلى مساحة العمل",
    heading: "مرحباً بعودتك",
    subheading: "اختر الطريقة المناسبة، وسنوضح لك الخطوة التالية.",
    preview: "معاينة تفاعلية — لن تُرسل أي بيانات",
    role: "أنا أدخل بصفتي",
    employee: "موظف", admin: "مسؤول", client: "عميل",
    identifier: "البريد الإلكتروني أو اسم المستخدم",
    identifierHint: "أدخل البريد الإلكتروني أو اسم المستخدم",
    password: "كلمة المرور",
    passwordHint: "أدخل كلمة المرور",
    forgot: "نسيت كلمة المرور؟",
    continue: "متابعة",
    methodsTitle: "طرق أخرى للدخول",
    social: "حساب خارجي",
    badge: "بطاقة الموظف", phone: "الهاتف / واتساب",
    biometric: "بصمة الجهاز", pin: "رمز سريع",
    qrHint: "امسح رمز بطاقة الموظف للمتابعة",
    phoneHint: "أدخل رقم الهاتف لاستلام رمز عبر واتساب",
    code: "رمز التحقق", sendCode: "إرسال الرمز",
    register: "إنشاء حساب", existing: "لديك حساب بالفعل؟",
    registerPrompt: "تحتاج إلى حساب جديد؟",
    factorTitle: "هل طُلب منك تحقق إضافي؟",
    factorSub: "اختر وسيلة التحقق المتاحة لحسابك.",
    totp: "تطبيق المصادقة", email: "البريد الإلكتروني",
    whatsapp: "واتساب", push: "موافقة الجهاز", recovery: "رمز الاسترداد",
    factorCode: "أدخل رمز التحقق", factorAction: "تأكيد محلي",
    return: "العودة إلى خيارات الدخول",
    reassuring: "خطوات واضحة، وخيارات بديلة عند الحاجة.",
    note: "هذه معاينة للواجهة فقط. الأزرار لا تسجل الدخول ولا تتصل بخدمة.",
    stepOne: "١", stepTwo: "٢", stepThree: "٣",
    stepMethod: "طريقة الدخول", stepConfirm: "بيانات الحساب", stepDone: "التحقق",
    socialHint: "ستستكمل هذه الطريقة عبر مزود الهوية في المنتج.",
    localHint: "تجربة محلية فقط — لا يتم إرسال الرمز.",
    selected: "محدد",
    registerName: "الاسم الكامل",
    nameHint: "اكتب اسمك الكامل",
    qrOpen: "فتح قارئ البطاقة",
    cameraHint: "ستظهر هنا معاينة قارئ بطاقة الموظف.",
    choose: "اختر طريقة الدخول",
  } : {
    eyebrow: "WORKSPACE ACCESS",
    heading: "Welcome back",
    subheading: "Choose a method and we’ll make the next step clear.",
    preview: "Interactive preview — no data is sent",
    role: "I’m signing in as",
    employee: "Employee", admin: "Administrator", client: "Client",
    identifier: "Email or username",
    identifierHint: "Enter your email or username",
    password: "Password",
    passwordHint: "Enter your password",
    forgot: "Forgot password?",
    continue: "Continue",
    methodsTitle: "Other ways to sign in",
    social: "Identity provider",
    badge: "Employee badge", phone: "Phone / WhatsApp",
    biometric: "Device biometric", pin: "Quick PIN",
    qrHint: "Scan your employee badge to continue",
    phoneHint: "Enter your phone number to receive a WhatsApp code",
    code: "Verification code", sendCode: "Send code",
    register: "Create an account", existing: "Already have an account?",
    registerPrompt: "Need a new account?",
    factorTitle: "Were you asked for another check?",
    factorSub: "Choose an available verification method for your account.",
    totp: "Authenticator app", email: "Email",
    whatsapp: "WhatsApp", push: "Device approval", recovery: "Recovery code",
    factorCode: "Enter verification code", factorAction: "Confirm locally",
    return: "Back to sign-in options",
    reassuring: "Clear steps, with another way forward if needed.",
    note: "Interface preview only. Buttons do not sign in or contact a service.",
    stepOne: "01", stepTwo: "02", stepThree: "03",
    stepMethod: "Method", stepConfirm: "Account details", stepDone: "Verification",
    socialHint: "This method would continue with the identity provider in the product.",
    localHint: "Local-only preview — the code is not sent.",
    selected: "Selected",
    registerName: "Full name",
    nameHint: "Enter your full name",
    qrOpen: "Open badge reader",
    cameraHint: "An employee badge reader preview would appear here.",
    choose: "Choose a sign-in method",
  };
  const isRtl = ar;

  const selectMethod = (next: AccessMethod) => {
    setMethod(next);
    setFactor(null);
    setMessage("");
  };
  const submitLocal = () => {
    if (method === "password" || method === "register") {
      if (!identifier.trim() || !password.trim()) {
        setMessage(ar ? "أكمل الحقول المطلوبة للمتابعة." : "Complete the required fields to continue.");
        return;
      }
    }
    setMessage(ar ? "تمت معاينة الخطوة التالية محلياً. لم يتم إرسال أي بيانات." : "Next step previewed locally. No data was sent.");
  };

  const factors: { id: Factor; label: string; Icon: typeof ShieldCheck }[] = [
    { id: "totp", label: copy.totp, Icon: KeyRound },
    { id: "email", label: copy.email, Icon: Mail },
    { id: "whatsapp", label: copy.whatsapp, Icon: MessageCircle },
    { id: "push", label: copy.push, Icon: Bell },
    { id: "recovery", label: copy.recovery, Icon: RotateCcw },
  ];
  const authMethods: { id: AccessMethod; label: string; short: string; Icon: typeof ShieldCheck }[] = [
    { id: "google", label: "Google", short: "G", Icon: Globe2 },
    { id: "github", label: "GitHub", short: "GH", Icon: Globe2 },
    { id: "apple", label: "Apple", short: "A", Icon: Globe2 },
    { id: "qr", label: copy.badge, short: "", Icon: QrCode },
    { id: "phone", label: copy.phone, short: "", Icon: Smartphone },
    { id: "bio", label: copy.biometric, short: "", Icon: Fingerprint },
    { id: "pin", label: copy.pin, short: "", Icon: KeyRound },
  ];

  return (
    <div className="qirox-login-preview gsa" dir={isRtl ? "rtl" : "ltr"} lang={language}>
      <style>{`
        .gsa { --gsa-navy:#10243d; --gsa-blue:#176bd2; --gsa-blue2:#e8f1fc; --gsa-ink:#14243a; --gsa-muted:#687789; --gsa-line:#dce4ed; --gsa-paper:#fff; --gsa-green:#2f7059; min-height:100vh; padding:clamp(18px,3vw,42px); background:radial-gradient(ellipse at 8% 8%,#eaf1f9 0,transparent 35%),#f5f7fa; color:var(--gsa-ink); font-family:"IBM Plex Sans Arabic",Cairo,system-ui,sans-serif; }
        .gsa button,.gsa input { font:inherit; }
        .gsa button { cursor:pointer; }
        .gsa button:focus-visible,.gsa input:focus-visible { outline:3px solid #68a9f5; outline-offset:2px; }
        .gsa-shell { max-width:1240px; margin:0 auto; }
        .gsa-header { display:flex; align-items:center; justify-content:space-between; gap:16px; margin:0 auto 28px; }
        .gsa-brand { display:flex; align-items:center; gap:11px; color:var(--gsa-navy); }
        .gsa-brand img { width:42px; height:42px; object-fit:contain; padding:5px; border-radius:13px; background:var(--gsa-navy); }
        .gsa-wordmark { font-weight:850; letter-spacing:.15em; font-size:18px; line-height:1.1; }
        .gsa-brand small { display:block; color:#758397; font-size:10px; letter-spacing:.08em; margin-top:4px; }
        .gsa-head-actions { display:flex; align-items:center; gap:10px; }
        .gsa-preview-tag { border:1px solid #d2dce8; background:#fff; border-radius:999px; padding:8px 12px; color:#56677b; font-size:11px; }
        .gsa-lang { display:flex; align-items:center; gap:6px; border:0; background:transparent; color:#53677d; padding:8px; border-radius:8px; font-size:12px; font-weight:700; }
        .gsa-layout { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(290px,.65fr); align-items:stretch; border:1px solid #dce3ec; background:#fff; border-radius:24px; overflow:hidden; box-shadow:0 24px 70px rgba(25,47,76,.09); }
        .gsa-main { padding:clamp(22px,4vw,48px); min-width:0; }
        .gsa-aside { background:var(--gsa-navy); color:white; padding:clamp(26px,4vw,44px); display:flex; flex-direction:column; justify-content:space-between; position:relative; overflow:hidden; }
        .gsa-aside:before { content:""; position:absolute; inset:auto -110px -160px auto; width:330px; height:330px; border:1px solid rgba(255,255,255,.11); border-radius:50%; box-shadow:0 0 0 36px rgba(255,255,255,.025),0 0 0 72px rgba(255,255,255,.02); pointer-events:none; }
        .gsa-aside > * { position:relative; z-index:1; }
        .gsa-overline { color:#6684a8; letter-spacing:.13em; text-transform:uppercase; font-size:10px; font-weight:800; margin:0 0 12px; }
        .gsa h1 { font-size:clamp(28px,3vw,38px); line-height:1.22; margin:0; color:var(--gsa-navy); letter-spacing:-.035em; font-weight:800; }
        .gsa-intro { color:#65758a; font-size:14px; line-height:1.8; margin:10px 0 26px; max-width:510px; }
        .gsa-stepbar { display:flex; align-items:center; gap:8px; margin-bottom:26px; color:#66778c; font-size:11px; }
        .gsa-step { display:flex; align-items:center; gap:7px; white-space:nowrap; }
        .gsa-step-num { width:23px; height:23px; display:grid; place-items:center; border:1px solid #d9e2ec; border-radius:50%; color:#77889b; font-size:10px; }
        .gsa-step.is-active { color:var(--gsa-blue); font-weight:800; }
        .gsa-step.is-active .gsa-step-num { background:var(--gsa-blue); border-color:var(--gsa-blue); color:white; }
        .gsa-step-line { height:1px; flex:1; background:#e1e7ee; min-width:12px; }
        .gsa-role-label,.gsa-field-label { display:block; color:#40536a; font-size:12px; font-weight:750; margin-bottom:9px; }
        .gsa-role-row { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:24px; }
        .gsa-role { border:1px solid var(--gsa-line); background:#fff; color:#52657b; border-radius:9px; padding:9px 13px; font-size:12px; transition:background .18s,border-color .18s,color .18s; }
        .gsa-role.active { color:#145bb0; border-color:#8cb7e9; background:#f0f6fd; font-weight:750; }
        .gsa-form { max-width:560px; }
        .gsa-field { margin-bottom:15px; }
        .gsa-input-wrap { position:relative; }
        .gsa-input { width:100%; min-height:47px; border:1px solid #d8e1eb; border-radius:10px; background:#fff; color:var(--gsa-ink); padding:12px 42px 12px 14px; font-size:13px; }
        [dir="ltr"] .gsa-input { padding:12px 14px 12px 42px; }
        .gsa-input::placeholder { color:#9ba8b7; }
        .gsa-input-icon { position:absolute; top:50%; transform:translateY(-50%); inset-inline-start:14px; color:#8292a4; width:16px; height:16px; pointer-events:none; }
        .gsa-field-line { display:flex; align-items:center; justify-content:space-between; gap:12px; }
        .gsa-text-button { border:0; padding:4px 0; background:transparent; color:#176bd2; font-size:11px; font-weight:700; }
        .gsa-primary { width:100%; border:0; border-radius:10px; background:var(--gsa-blue); color:#fff; min-height:47px; font-size:13px; font-weight:800; display:flex; align-items:center; justify-content:center; gap:9px; transition:background .18s,transform .18s; }
        .gsa-primary:hover { background:#105dbd; transform:translateY(-1px); }
        .gsa-divider { display:flex; align-items:center; gap:12px; color:#8a98a8; font-size:10px; margin:21px 0 14px; }
        .gsa-divider:before,.gsa-divider:after { content:""; height:1px; flex:1; background:#e5eaf0; }
        .gsa-method-heading { color:#40536a; font-size:12px; font-weight:800; margin:0 0 10px; }
        .gsa-social-row { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:9px; }
        .gsa-social { min-height:40px; border:1px solid #dce4ed; background:#fff; border-radius:9px; display:flex; align-items:center; justify-content:center; gap:8px; color:#3a4d63; font-size:11px; font-weight:700; transition:border-color .18s,background .18s; }
        .gsa-social:hover,.gsa-option:hover { border-color:#8eb8e9; background:#f7fbff; }
        .gsa-social-glyph { font-size:12px; color:#335a88; font-weight:850; }
        .gsa-option-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; }
        .gsa-option { min-height:67px; padding:9px 6px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:5px; border:1px solid #dce4ed; border-radius:10px; background:#fff; color:#52657b; font-size:10px; text-align:center; transition:border-color .18s,background .18s; }
        .gsa-option svg { width:17px; height:17px; color:#4974a6; }
        .gsa-option.active { border-color:#72a5df; background:#eef6ff; color:#135cae; box-shadow:inset 0 0 0 1px #b8d3f1; }
        .gsa-register-line { display:flex; align-items:center; justify-content:center; gap:5px; margin-top:18px; color:#78889a; font-size:11px; }
        .gsa-message { margin-top:12px; padding:10px 12px; border:1px solid #c7ddcf; border-radius:9px; color:#285b47; background:#f1f8f3; font-size:11px; line-height:1.6; }
        .gsa-error { border-color:#e6c8c2; color:#8e4032; background:#fff6f3; }
        .gsa-selected-panel { margin:16px 0 0; padding:14px; background:#f5f8fb; border:1px solid #e2e9f1; border-radius:12px; }
        .gsa-selected-top { display:flex; align-items:center; gap:9px; color:#29415e; font-size:12px; font-weight:800; }
        .gsa-selected-top svg { color:#3975b4; width:18px; height:18px; }
        .gsa-selected-panel p { color:#728195; font-size:11px; line-height:1.65; margin:7px 0 10px; }
        .gsa-qrbox { height:82px; border:1px dashed #adc1d7; border-radius:9px; background:repeating-linear-gradient(135deg,#f7faff,#f7faff 7px,#eff5fb 7px,#eff5fb 14px); display:grid; place-items:center; color:#5c7898; font-size:11px; }
        .gsa-mini-input { width:100%; border:1px solid #d8e1eb; border-radius:8px; background:#fff; min-height:39px; padding:9px 11px; color:var(--gsa-ink); font-size:12px; }
        .gsa-aside-label { color:#a7bdd5; font-size:10px; letter-spacing:.13em; text-transform:uppercase; margin:0 0 16px; font-weight:800; }
        .gsa-aside h2 { color:#fff; font-size:clamp(23px,2.4vw,31px); line-height:1.45; margin:0; font-weight:750; letter-spacing:-.02em; }
        .gsa-aside-copy { color:#b5c4d6; font-size:13px; line-height:1.9; margin:13px 0 28px; max-width:300px; }
        .gsa-flow { border-top:1px solid rgba(255,255,255,.15); padding-top:23px; }
        .gsa-flow-title { color:#d6e2ee; font-size:11px; font-weight:750; margin:0 0 13px; }
        .gsa-flow-list { display:grid; gap:12px; }
        .gsa-flow-item { display:flex; align-items:center; gap:11px; color:#aec0d4; font-size:11px; }
        .gsa-flow-item b { width:24px; height:24px; border:1px solid rgba(255,255,255,.25); border-radius:50%; display:grid; place-items:center; color:#dbe6f1; font-size:10px; font-weight:700; }
        .gsa-secure-note { display:flex; align-items:flex-start; gap:9px; border:1px solid rgba(255,255,255,.15); border-radius:11px; padding:12px; color:#c5d2e0; font-size:10px; line-height:1.7; margin-top:28px; }
        .gsa-secure-note svg { color:#90b5a7; width:16px; height:16px; flex:none; margin-top:1px; }
        .gsa-factor-area { border-top:1px solid #e5eaf0; margin-top:25px; padding-top:19px; }
        .gsa-factor-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:12px; }
        .gsa-factor-head h3 { font-size:12px; margin:0; color:#40536a; }
        .gsa-factor-head p { font-size:10px; color:#8996a5; margin:4px 0 0; }
        .gsa-factor-grid { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:7px; }
        .gsa-factor { border:1px solid #e0e6ed; border-radius:9px; background:#fff; color:#64758a; padding:9px 5px; min-height:58px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:5px; font-size:9px; }
        .gsa-factor svg { width:15px; height:15px; color:#6080a4; }
        .gsa-factor.active { border-color:#8ab4e5; color:#185eaf; background:#f2f7fd; }
        .gsa-factor-detail { display:flex; align-items:center; gap:10px; padding:11px 12px; margin-top:9px; border-radius:9px; background:#f4f8fc; color:#65758a; font-size:10px; line-height:1.6; }
        .gsa-factor-detail strong { color:#304761; }
        .gsa-factor-detail svg { width:16px; height:16px; color:#4779ae; flex:none; }
        .gsa-footnote { max-width:1240px; margin:15px auto 0; text-align:center; color:#8794a3; font-size:10px; }
        .gsa-back { border:0; background:transparent; color:#176bd2; padding:0; font-size:11px; font-weight:750; margin-bottom:12px; display:flex; align-items:center; gap:6px; }
        @media(max-width:900px) { .gsa-layout { grid-template-columns:1fr; } .gsa-aside { min-height:240px; } .gsa-aside-copy { margin-bottom:18px; } .gsa-flow { padding-top:16px; } .gsa-flow-list { grid-template-columns:repeat(3,1fr); } .gsa-secure-note { margin-top:18px; } }
        @media(max-width:600px) { .gsa { padding:14px; } .gsa-header { margin-bottom:17px; } .gsa-brand img { width:36px;height:36px; } .gsa-preview-tag { display:none; } .gsa-layout { border-radius:17px; } .gsa-main { padding:22px 17px; } .gsa-stepbar { gap:5px; font-size:9px; } .gsa-step { gap:5px; } .gsa-role-row { gap:6px; margin-bottom:19px; } .gsa-role { padding:8px 10px; font-size:11px; } .gsa-option-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } .gsa-option { flex-direction:row; justify-content:flex-start; min-height:48px; padding:8px 10px; text-align:start; } .gsa-social-row { gap:6px; } .gsa-social { font-size:10px; } .gsa-factor-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } .gsa-factor { min-height:54px; } .gsa-aside { padding:25px 20px; min-height:auto; } .gsa-flow-list { grid-template-columns:1fr; } .gsa-aside h2 { font-size:24px; } .gsa-factor-head { display:block; } }
        @media(prefers-reduced-motion:reduce) { .gsa *, .gsa *:before,.gsa *:after { transition:none!important; scroll-behavior:auto!important; } }
      `}</style>
      <div className="gsa-shell">
        <header className="gsa-header">
          <div className="gsa-brand">
            <img src="/__mockup/images/qirox-icon-nobg.png" alt="QIROX" />
            <div><div className="gsa-wordmark">QIROX</div><small>Systems Factory</small></div>
          </div>
          <div className="gsa-head-actions">
            <span className="gsa-preview-tag">{copy.preview}</span>
            <button className="gsa-lang" type="button" onClick={() => setLanguage(ar ? "en" : "ar")} aria-label={ar ? "Switch to English" : "التبديل إلى العربية"}>
              <Globe2 size={15} /> {ar ? "English" : "العربية"}
            </button>
          </div>
        </header>
        <div className="gsa-layout">
          <main className="gsa-main">
            {method !== "password" && method !== "register" && factor === null && (
              <button type="button" className="gsa-back" onClick={() => selectMethod("password")}>
                {isRtl ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}{copy.return}
              </button>
            )}
            <p className="gsa-overline">{copy.eyebrow}</p>
            <h1>{method === "register" ? copy.register : copy.heading}</h1>
            <p className="gsa-intro">{copy.subheading}</p>
            <div className="gsa-stepbar" aria-label={copy.choose}>
              <div className="gsa-step is-active"><span className="gsa-step-num">{copy.stepOne}</span>{copy.stepMethod}</div>
              <span className="gsa-step-line" />
              <div className={`gsa-step ${method !== "password" ? "is-active" : ""}`}><span className="gsa-step-num">{copy.stepTwo}</span>{copy.stepConfirm}</div>
              <span className="gsa-step-line" />
              <div className={`gsa-step ${factor ? "is-active" : ""}`}><span className="gsa-step-num">{copy.stepThree}</span>{copy.stepDone}</div>
            </div>

            <label className="gsa-role-label">{copy.role}</label>
            <div className="gsa-role-row" role="group" aria-label={copy.role}>
              {(["employee", "admin", "client"] as const).map((item) => (
                <button key={item} className={`gsa-role ${role === item ? "active" : ""}`} type="button" aria-pressed={role === item} onClick={() => setRole(item)}>
                  {copy[item]}
                </button>
              ))}
            </div>

            {(method === "password" || method === "register") && !factor && (
              <form className="gsa-form" onSubmit={(event) => { event.preventDefault(); submitLocal(); }}>
                {method === "register" && <div className="gsa-field">
                  <label className="gsa-field-label" htmlFor="gsa-name">{copy.registerName}</label>
                  <div className="gsa-input-wrap"><UserRound className="gsa-input-icon" /><input id="gsa-name" className="gsa-input" placeholder={copy.nameHint} autoComplete="name" /></div>
                </div>}
                <div className="gsa-field">
                  <label className="gsa-field-label" htmlFor="gsa-identifier">{copy.identifier}</label>
                  <div className="gsa-input-wrap"><Mail className="gsa-input-icon" /><input id="gsa-identifier" className="gsa-input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder={copy.identifierHint} autoComplete="username" /></div>
                </div>
                <div className="gsa-field">
                  <div className="gsa-field-line"><label className="gsa-field-label" htmlFor="gsa-password">{copy.password}</label>{method === "password" && <button className="gsa-text-button" type="button" onClick={() => setMessage(ar ? "يمكن استعادة كلمة المرور من مسار المنتج." : "Password recovery is available in the product flow.")}>{copy.forgot}</button>}</div>
                  <div className="gsa-input-wrap"><LockKeyhole className="gsa-input-icon" /><input id="gsa-password" className="gsa-input" type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={copy.passwordHint} autoComplete={method === "register" ? "new-password" : "current-password"} /><button type="button" aria-label={showPassword ? (ar ? "إخفاء كلمة المرور" : "Hide password") : (ar ? "إظهار كلمة المرور" : "Show password")} onClick={() => setShowPassword(!showPassword)} className="gsa-text-button" style={{position:"absolute",insetInlineEnd:12,top:14}}><ChevronDown size={15} style={{transform:showPassword?"rotate(180deg)":"none"}} /></button></div>
                </div>
                <button className="gsa-primary" type="submit">{method === "register" ? copy.register : copy.continue}{isRtl ? <ArrowLeft size={16} /> : <ArrowRight size={16} />}</button>
                {message && <div className={`gsa-message ${!identifier || !password ? "gsa-error" : ""}`} role="status">{message}</div>}
                <div className="gsa-divider">{copy.methodsTitle}</div>
                <div className="gsa-social-row">
                  {authMethods.slice(0,3).map((item) => <button key={item.id} type="button" className="gsa-social" onClick={() => selectMethod(item.id)}><span className="gsa-social-glyph">{item.short}</span>{item.label}</button>)}
                </div>
                <h2 className="gsa-method-heading">{copy.methodsTitle}</h2>
                <div className="gsa-option-grid">
                  {authMethods.slice(3).map(({id,label,Icon}) => <button key={id} type="button" className={`gsa-option ${method === id ? "active" : ""}`} aria-pressed={method === id} onClick={() => selectMethod(id)}><Icon />{label}</button>)}
                </div>
                <div className="gsa-register-line">
                  {method === "register" ? copy.existing : copy.registerPrompt}
                  <button type="button" className="gsa-text-button" onClick={() => { selectMethod(method === "register" ? "password" : "register"); setMessage(""); }}>{method === "register" ? copy.continue : copy.register}</button>
                </div>
              </form>
            )}

            {method !== "password" && method !== "register" && !factor && (
              <section className="gsa-selected-panel" aria-live="polite">
                <div className="gsa-selected-top">{method === "qr" ? <QrCode /> : method === "phone" ? <Smartphone /> : method === "bio" ? <Fingerprint /> : method === "pin" ? <KeyRound /> : <Globe2 />}{method === "qr" ? copy.badge : method === "phone" ? copy.phone : method === "bio" ? copy.biometric : method === "pin" ? copy.pin : method.toUpperCase()}</div>
                <p>{method === "qr" ? copy.qrHint : method === "phone" ? copy.phoneHint : method === "bio" ? (ar ? "استخدم بصمة الجهاز المتاحة على هذا الجهاز." : "Use the biometric option available on this device.") : method === "pin" ? (ar ? "أدخل رمز الدخول السريع المرتبط بحسابك." : "Enter the quick PIN associated with your account.") : copy.socialHint}</p>
                {method === "qr" && <><div className="gsa-qrbox"><QrCode size={29} />&nbsp;{copy.cameraHint}</div><button type="button" className="gsa-primary" style={{marginTop:10}} onClick={() => setMessage(copy.localHint)}><QrCode size={15} />{copy.qrOpen}</button></>}
                {method === "phone" && <><input className="gsa-mini-input" aria-label={copy.phone} placeholder={ar ? "+966 5X XXX XXXX" : "+1 (555) 000-0000"} dir="ltr" /><button type="button" className="gsa-primary" style={{marginTop:10}} onClick={() => setMessage(copy.localHint)}>{copy.sendCode}</button><div style={{marginTop:10}}><label className="gsa-field-label" htmlFor="gsa-phone-code">{copy.code}</label><input id="gsa-phone-code" className="gsa-mini-input" inputMode="numeric" placeholder="••••••" /></div></>}
                {method === "bio" && <button type="button" className="gsa-primary" onClick={() => setMessage(copy.localHint)}><Fingerprint size={16} />{copy.continue}</button>}
                {method === "pin" && <><input className="gsa-mini-input" aria-label={copy.pin} inputMode="numeric" type="password" placeholder="••••" /><button type="button" className="gsa-primary" style={{marginTop:10}} onClick={() => setMessage(copy.localHint)}><KeyRound size={15} />{copy.continue}</button></>}
                {["google","github","apple"].includes(method) && <button type="button" className="gsa-primary" onClick={() => setMessage(copy.localHint)}>{copy.continue}{isRtl ? <ArrowLeft size={15} /> : <ArrowRight size={15} />}</button>}
                {message && <div className="gsa-message" role="status">{message}</div>}
              </section>
            )}

            <section className="gsa-factor-area">
              <div className="gsa-factor-head"><div><h3>{copy.factorTitle}</h3><p>{copy.factorSub}</p></div><ShieldCheck size={17} color="#557aa3" /></div>
              <div className="gsa-factor-grid">
                {factors.map(({id,label,Icon}) => <button type="button" key={id} className={`gsa-factor ${factor === id ? "active" : ""}`} aria-pressed={factor === id} onClick={() => { setFactor(factor === id ? null : id); setMessage(""); }}><Icon />{label}</button>)}
              </div>
              {factor && <div className="gsa-factor-detail" aria-live="polite">
                {factor === "totp" ? <KeyRound /> : factor === "email" ? <Mail /> : factor === "whatsapp" ? <MessageCircle /> : factor === "push" ? <Bell /> : <RotateCcw />}
                <div><strong>{copy[factor]}</strong><div>{factor === "push" ? (ar ? "ستصل مطالبة إلى جهازك للموافقة على محاولة الدخول." : "An approval request would appear on your device.") : factor === "recovery" ? (ar ? "استخدم رمز استرداد محفوظاً مسبقاً." : "Use a previously saved recovery code.") : (ar ? "أدخل رمز التحقق للمتابعة." : "Enter the verification code to continue.")}</div></div>
                {factor !== "push" && <input className="gsa-mini-input" style={{maxWidth:130}} aria-label={copy.factorCode} placeholder={factor === "recovery" ? "••••-••••" : "000000"} />}
                <button type="button" className="gsa-text-button" onClick={() => setMessage(copy.localHint)}>{factor === "push" ? (ar ? "عرض الطلب" : "Preview request") : copy.factorAction}</button>
              </div>}
            </section>
          </main>
          <aside className="gsa-aside">
            <div>
              <p className="gsa-aside-label">QIROX · ACCESS</p>
              <h2>{copy.reassuring}</h2>
              <p className="gsa-aside-copy">{ar ? "سواء كنت موظفاً أو مسؤولاً أو عميلاً، ابدأ بالطريقة التي تناسبك. يمكنك الرجوع واختيار مسار آخر في أي وقت." : "Whether you’re an employee, administrator, or client, start with the method that suits you. You can return and choose another path at any time."}</p>
              <div className="gsa-flow">
                <p className="gsa-flow-title">{ar ? "مسار الدخول" : "Your sign-in flow"}</p>
                <div className="gsa-flow-list">
                  <div className="gsa-flow-item"><b>{copy.stepOne}</b>{copy.stepMethod}</div>
                  <div className="gsa-flow-item"><b>{copy.stepTwo}</b>{copy.stepConfirm}</div>
                  <div className="gsa-flow-item"><b>{copy.stepThree}</b>{copy.stepDone}</div>
                </div>
              </div>
            </div>
            <div className="gsa-secure-note"><BadgeCheck /><span>{ar ? "إذا تعذرت إحدى الطرق، يمكنك العودة واختيار طريقة أخرى أو استخدام خيار الاسترداد." : "If a method isn’t available, return to choose another or use a recovery option."}</span></div>
          </aside>
        </div>
        <p className="gsa-footnote">{copy.note}</p>
      </div>
    </div>
  );
}

export default GuidedSecureAccess;
