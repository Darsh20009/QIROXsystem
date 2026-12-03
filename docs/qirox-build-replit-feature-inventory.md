# حصر ميزات Replit وأولويات QIROX Build

**تاريخ المراجعة:** 3 ديسمبر 2026  
**النطاق:** مقارنة وثائق Replit الرسمية بالكود الحالي لمساحة QIROX Build وQIROX AI Hub ومزودي النشر.  
**حدود التحقق:** هذه مراجعة للوثائق والكود؛ لم تُربط حسابات مزودي الخدمة، ولم يُجر اختبار نشر خارجي أو اختبار مستخدم مسجل الدخول. لذلك تعني «موجودة» وجود مسار واضح في الكود، لا ضمان أن كل تكامل يعمل في هذا الحساب أو في الإنتاج.

## الخلاصة التنفيذية

QIROX Build لديه أساس عملي لمساحة تطوير واحدة: محرر Monaco، شجرة ملفات، قوالب أولية، تشغيل وبناء، معاينة، سجلات قصيرة العمر، إعداد متغيرات مشروع، مساعد AI، وبعض عمليات GitHub والنشر الخارجي. لكنه ليس منصة استضافة أو تعاون متعددة المستأجرين بمستوى Replit، ولا ينبغي وصفه بذلك قبل سد فجوات العزل والموثوقية والتشغيل.

أهم قرار قبل توسيع الاستخدام هو فصل تشغيل كود المشاريع عن حساب خادم QIROX وملفاته. الكود الحالي يشغّل أوامر المشاريع كعمليات فرعية على مضيف التطبيق، ويقلل متغيرات البيئة لكنه لا يثبت وجود حاوية أو حد CPU/ذاكرة/شبكة لكل مشروع. قوائم الأوامر وحدها ليست عزلًا للنظام. إلى أن يُعالج ذلك، أبقِ التشغيل ضمن نطاق موثوق ولا تفتح تنفيذ كود غير موثوق على نطاق عام.

كذلك يحتاج وكيل البناء إلى اختبار وظيفي قبل اعتبار مسار AI جاهزًا: `server/sandbox-agent.ts` يتعامل مع ناتج `getOpenAIClient()` على أنه `{ client, model }`، بينما `server/lib/openai-client.ts` يعيد عميل OpenAI مباشرة. هذا تعارض ظاهر في مصدر الاستدعاء؛ لم أختبره على جلسة فعلية، لذلك صنّفت تشغيل الوكيل «جزئيًا/غير متحقق» وأوصي بحسمه في مهمة توسعة QIROX Build.

## مفتاح الحالة

- **موجودة:** توجد وظيفة أساسية واضحة في QIROX Build؛ لا يعني ذلك تكافؤًا كاملًا أو اختبار كل مزود.
- **جزئية:** توجد أجزاء من الوظيفة، لكن ينقصها نطاق أو موثوقية أو حماية أو تكامل.
- **غير موجودة:** لم يظهر مسار مقابل في الملفات التي تمت مراجعتها.

## مصفوفة المقارنة

| المجال | ما توثقه Replit | حالة QIROX Build | ما وجدته في QIROX والفجوة |
|---|---|---|---|
| وكيل البرمجة بالذكاء الاصطناعي | ينشئ تطبيقات من وصف، ويقرأ المشروع ويعدّل عدة ملفات، ويصلح ويختبر التطبيق. يدعم اختبار الواجهة من متصفح حقيقي. [Agent](https://docs.replit.com/features/agent/overview) · [App Testing](https://docs.replit.com/features/agent/app-testing) | **جزئية** | توجد أوضاع إنشاء/تعديل/شرح/مشروع كامل ووكيل يكتب ملفات ويشغّل أوامر تحقق. الوكيل لا يعرض مراجعة فرق واضحة قبل تطبيق التغييرات، ولا يوجد اختبار متصفح آلي ظاهر. يوجد تعارض محتمل في طريقة استلام عميل AI، ويجب حسمه باختبار فعلي قبل اعتبار الوكيل جاهزًا. |
| ربط AI Hub | توثق Replit دمج Agent مع الموصلات والخدمات المتصلة. [Agent Integrations](https://docs.replit.com/features/integrations/overview) | **جزئية** | لدى QIROX AI Hub واجهة مستقلة للمحادثة وإدارة المعرفة والمفاتيح والإعدادات، لكن وكيل مساحة البناء يستدعي عميل `openai-client` مباشرة؛ لم يظهر ربطه بمسار RAG/المعرفة الخاص بـQIROX AI Hub. |
| المحرر وشجرة الملفات | محرر مشروع متكامل مع استكشاف الملفات وأدوات مساحة العمل. [Editor & Tools](https://docs.replit.com/features/editor/editor-and-tools) | **موجودة** | يوجد محرر Monaco، تبويبات، شجرة ملفات، بحث وأوامر سريعة. هذه أساس جيد للتحرير، وليست كل أدوات محرر Replit. |
| القوالب وإنشاء المشروع | توضح وثائق Replit الحالية أن قوالب البداية أُزيلت؛ البدء يكون بالوصف، استيراد مستودع، أو عمل Remix لمشروع منشور. [Developer Frameworks](https://docs.replit.com/features/project-setup/developer-frameworks) · [Import](https://docs.replit.com/build/import-from-providers) · [Remix](https://docs.replit.com/features/projects-and-artifacts/remix-an-app) | **جزئية** | QIROX يوفّر ستة نماذج بداية: HTML/JS، Node API، Express، React، Vue وNext.js، مع استيراد مستودع GitHub. لا يظهر استيراد موحد لمزودي GitHub وGitLab وBitbucket ولا معرض Remix مماثل. |
| سطر الأوامر وإدارة الحزم | توفر Replit Shell للوصول إلى سطر الأوامر، وأدوات إدارة الاعتماديات وإعداد المشروع. [Shell](https://docs.replit.com/features/workspace-tools/shell) · [Dependencies](https://docs.replit.com/features/project-setup/dependency-management) | **جزئية** | توجد خانة أوامر ومخرجات تشغيل مع قائمة أوامر مسموحة، وليست طرفية تفاعلية كاملة بمدخل مستمر. يمكن تشغيل بعض أوامر npm وPython وGit، لكن لا توجد واجهة مستقلة لاكتشاف/إدارة الحزم بمستوى Replit. |
| تشغيل وبناء وإيقاف المشروع | تتعامل Replit مع إعداد التطبيق وأوامر التشغيل والمنافذ ضمن مساحة المشروع. [Configuration](https://docs.replit.com/features/project-setup/configuration) · [Ports](https://docs.replit.com/features/project-setup/ports) | **موجودة** | توجد عمليات بدء وإيقاف وإعادة تشغيل وبناء واكتشاف منفذ معاينة. التشغيل ينفّذ على خادم QIROX نفسه؛ ليس خدمة تشغيل مستمرة موزعة أو ذات تحجيم تلقائي. حالة العمليات محفوظة في الذاكرة، لذلك لا تعادل تشغيلًا إنتاجيًا دائمًا. |
| المعاينة واختبار الصفحة | تعرض Replit التطبيق في Preview/Webview، مع أدوات تنقل واختبار. [Preview](https://docs.replit.com/features/editor/preview) · [App Testing](https://docs.replit.com/features/agent/app-testing) | **موجودة جزئيًا** | توجد معاينة داخلية عبر proxy، ورمز وصول قصير العمر، وإمكانية تحديد عنصر من المعاينة لتوجيه التعديل. لا يوجد مسار اختبار متصفح آلي مماثل لاختبار Replit Agent للتدفقات والاستجابة وإمكانية الوصول. |
| Console والسجلات | Console للمخرجات، ومراقبة نشر تشمل الطلبات والحالة والموارد، مع سجل نشر محتفظ به بحسب الوثائق. [Console](https://docs.replit.com/features/workspace-tools/console) · [Monitoring](https://docs.replit.com/features/publishing/monitoring-a-deployment) | **جزئية** | مخرجات العمليات تُرسل عبر WebSocket وتُحفظ مؤقتًا بحد أقصى 500 سطر في الذاكرة. لا يظهر سجل Build محلي دائم بعد إعادة تشغيل خادم QIROX. مزودات النشر الخارجية قد تعيد سجلاتها؛ لا توجد لوحة موحدة لمؤشرات uptime/الطلبات/CPU/الذاكرة لكل مشروع داخل QIROX Build. |
| الأسرار ومتغيرات البيئة | تحفظ Replit Secrets القيم الحساسة وتوفرها للتطبيق كمتغيرات بيئة. [Secrets](https://docs.replit.com/core-concepts/project-editor/app-setup/secrets) | **جزئية** | متغيرات كل مشروع مشفرة في Mongo وتُحقن في عمليات المشروع من دون توريث بيئة QIROX كاملة. تستطيع واجهة المشروع قراءة القيمة المفكوكة لصاحب المشروع/من يملك صلاحية الوصول؛ وهذا يختلف عن إدارة أسرار لا تعرض القيمة بعد حفظها. مفاتيح مزودي الخدمات الخارجية تبقى إعدادًا منفصلًا. |
| قاعدة بيانات لكل تطبيق | توفر Replit PostgreSQL مُدارًا، مع فصل قاعدة تطوير عن الإنتاج بحسب الوثائق. [SQL Database](https://docs.replit.com/features/data-and-storage/sql-database) · [Dev and Production](https://docs.replit.com/features/data-and-storage/development-and-production) | **غير موجودة** | تخزين QIROX Mongo لملفات وبيانات مساحة البناء لا ينشئ قاعدة بيانات مستقلة لكل تطبيق يطوره العميل. يمكن للمستخدم إدخال اتصال قاعدة خارجية كمتغير مشروع، لكن لا يوجد إنشاء/نسخ/تبديل قاعدة تطوير وإنتاج من QIROX Build. |
| تخزين الملفات الكبيرة | توفر Replit App Storage لتخزين ملفات التطبيق غير المنظمة. [App Storage](https://docs.replit.com/features/data-and-storage/object-storage) | **غير موجودة** | الملفات المصدرية تحفظ ضمن ملفات مساحة البناء وسجلات Mongo؛ لم يظهر منتج تخزين كائنات مستقل مع أذونات وحصص وربط لكل تطبيق. |
| Git وGitHub | توثق Replit إدارة الفروع والالتزامات والمزامنة مع GitHub/GitLab وطلبات المراجعة. [Version Control](https://docs.replit.com/learn/projects-and-artifacts/version-control) · [Git interface](https://docs.replit.com/features/workspace-tools/git-interface) | **جزئية** | QIROX يدعم حالة Git، استيرادًا وسحبًا ودفعًا إلى GitHub، وبعض إنشاء المستودعات عند اتصال الحساب. التوثيق في مساحة البناء لا يثبت وجود تجربة طلبات Pull/Merge أو تعاون ومراجعة متكاملة مع GitLab/Bitbucket. إدخال PAT متاح في الواجهة العامة، لذا يجب إبقاؤه مؤقتًا وعدم حفظه في إعداد remote. |
| نقاط حفظ واستعادة | تحفظ Replit نقاط تقدم وتدعم الرجوع إلى حالة سابقة. [Checkpoints and Rollbacks](https://docs.replit.com/features/version-control/checkpoints-and-rollbacks) | **جزئية** | يوجد سجل Git، ونسخة حماية عند تدفق رفع محدد لمساحة طلبات الإدارة، لكن لم يظهر checkpoint تلقائي مستقل في مساحة البناء، أو معاينة فرق/استعادة ملف-ملف من الواجهة. لا تفترض أن كل Push ينشئ نسخة حماية تلقائية لكل نوع مشروع. |
| النشر والاستضافة | توفر Replit أنواع نشر Autoscale وStatic وReserved VM وScheduled، ولقطة إنتاج مستقلة عن Preview. [Deployment Types](https://docs.replit.com/features/publishing/deployment-types) · [Publishing](https://docs.replit.com/features/publishing/overview) | **جزئية** | QIROX يجهز نشرًا عبر Vercel أو Railway أو Render، مع وضع محاكاة لا ينشئ خدمة عامة. Railway/Render يحتاجان مفتاحًا وسعة مؤكدة؛ ويوقف QIROX بدء نشر جديد عندما تكون السعة مجهولة أو متجاوزة. لا يوجد مزود استضافة QIROX ذاتي بمستويات التحجيم الأربعة أو تكوين موارد Replit. |
| النطاقات ومراقبة النشر | توفر Replit ربط نطاقات ومراقبة للنشر. [Custom Domains](https://docs.replit.com/features/publishing/custom-domains) · [Monitoring](https://docs.replit.com/features/publishing/monitoring-a-deployment) | **جزئية** | توجد واجهة نطاق مخصص وسجل تشغيل للنشر الخارجي، لكن الجاهزية تعتمد على ربط المزود وملكيته وإعداداته. لا تُعتبر المحاكاة موقعًا منشورًا ولا رابطًا حيًا. |
| التكاملات والموصلات | تسمح Replit بربط خدمات خارجية مرة واحدة ثم استخدام بيانات اعتمادها من Agent والتطبيق. [Integrations](https://docs.replit.com/features/integrations/overview) · [Connector setup](https://docs.replit.com/replitai/managing-connectors) | **جزئية** | توجد تكاملات منفردة لـGitHub ومزودي النشر؛ لا يوجد في مساحة البناء دليل موصلات عام يربط خدمات أخرى بتفويض وإدارة مركزيين. الاعتماديات الخارجية تُضبط غالبًا يدويًا بمتغيرات المشروع. |
| العمل الجماعي الفوري | تدعم Replit التعاون المباشر وفرق العمل والعمل على المشروع نفسه. [Invite teammates](https://docs.replit.com/build/invite-teammates) · [Multiplayer](https://docs.replit.com/features/editor/user-settings) | **غير موجودة** | توجد صلاحيات مالك ومدير وبعض عضوية المطورين، لكن WebSocket المرصود مخصص لحالة التشغيل والسجلات/المعاينة، وليس مزامنة تحرير لحظية أو مؤشرات وجود وتعارضات متعددة المستخدمين. |
| العزل والحصص | تصف Replit مساحة عمل مُدارة؛ تفاصيل العزل الداخلية ليست ضمن هذا التقييم. | **غير موجودة كضمان متعدد المستأجرين مثبت** | في QIROX، قوائم الأوامر وتقليل متغيرات البيئة والتحقق من المالك وسائل دفاع مفيدة، لكنها لا تثبت عزل نظام التشغيل عن مضيف التطبيق أو حدود CPU/الذاكرة/الشبكة لكل مشروع. يوجد `maxDiskMB` في نموذج البيانات، لكن لم يظهر enforcement لهذا الحد في مسارات البناء المفحوصة. هذه فجوة مانعة للتوسع العام حتى تُعالج وتُختبر. |

## لقطة الحالة الحالية في QIROX

1. `FEATURE_QIROX_BUILD_V1` مفعّل افتراضيًا في إعدادات أعلام الميزات.
2. واجهة System Builder تستعمل مكونات مستقلة للمحرر، الملفات، الذكاء الاصطناعي، متغيرات البيئة، GitHub والنشر.
3. تخزين الملفات متصل بسجلات Mongo ونظام ملفات المشروع. عمليات تشغيل المستخدم تحفظ مخرجات محدودة في الذاكرة.
4. مساعد البناء يستخدم عميل OpenAI-compatible المشترك أو مسارًا محليًا احتياطيًا، لكنه ليس موصولًا في المسار المفحوص مباشرة بمحادثة QIROX AI Hub/RAG.
5. أزرار ومزودات GitHub والنشر موجودة في الكود، لكن لا يُثبت ذلك أن OAuth أو أسرار المزودين متصلة حاليًا. لا توجد تكاملات مضافة إلى مساحة العمل في لقطة المراجعة.

## خارطة أولويات مقترحة

| الأولوية | النتيجة المطلوبة | مبرر الترتيب والاعتمادات |
|---|---|---|
| **P0 — قبل إتاحة كود غير موثوق** | عزل تشغيل كل مشروع عن مضيف QIROX والمشاريع الأخرى، مع حدود CPU/ذاكرة/مدة/قرص/منافذ وسياسة شبكة، وتنظيف عمليات المشروع عند الإيقاف. اختبر أن عمليات المشروع لا ترث أسرار QIROX ولا تقرأ ملفات مشروع آخر. | الخطر هنا أعلى من نقص الميزات: تشغيل شيفرة عميل على نفس حساب خادم المنصة قد يعرّض بيانات واعتمادات منصة أخرى. لا يُعالج هذا بمجرد تحسين واجهة أو قائمة أوامر. |
| **P1 — موثوقية مساحة البناء** | حسم استدعاء AI، عرض خطة/فرق قبل التطبيق، سجل تغييرات واستعادة قابلة للفهم، حفظ سجلات مفيد بعد إعادة التشغيل، واختبار تشغيل/بناء/معاينة من البداية للنهاية. | يبني على QIROX Build الموجود، ويجب أن يسبق وعد المستخدم بأن «الذكاء الاصطناعي يبرمج ويصلح تلقائيًا». يتوافق مع مهمة **#5** المجدولة. |
| **P2 — مستودعات ونشر قابلان للتكرار** | OAuth آمن أو صلاحية GitHub مُدارة، مستودع مستقل لكل تطبيق، Push/PR واضح، فحص بناء قبل النشر، حالة نشر حقيقية، وسجل/استعادة. ابقِ حدود السعة والتكلفة مؤكدة قبل إنشاء موارد خارجية. | QIROX لديه عمليات GitHub ومهايئات نشر موجودة، لكن اتصال المزود وحالته لا يُفترضان. يتوافق مع مهمة **#6** بعد اكتمال #5. |
| **P3 — خدمات بيانات المشروع** | إذا ثبت طلب العملاء: إنشاء قاعدة PostgreSQL وتخزين ملفات منفصلين لكل مشروع، فصل تطوير/إنتاج، نسخ احتياطي واستعادة، حصص وقياس استخدام وتكلفة قبل الإتاحة. | يعتمد على بنية تشغيل وفوترة ومراقبة وعزل. لا تخلط قواعد عملاء QIROX الداخلية مع قواعد التطبيقات التي يصنعها العميل. |
| **P4 — تكاملات خارجية** | إضافة موصلات بموافقة واضحة لكل مستخدم، نطاق صلاحيات محدود، حفظ بيانات اعتماد خادمي، وإظهار الموصلات المتاحة فقط. | لا تستخدم متغيرات مشروع أو PAT مشتركًا بديلًا عن نموذج تفويض آمن؛ يجب أن تكون هناك إدارة دورة حياة وإبطال للتكامل. |
| **P5 — تعاون لحظي** | حضور أعضاء الفريق، تعديل متزامن مع معالجة التعارض، صلاحيات مشاهدة/تعديل، وسجل تدقيق. | يأتي بعد ثبات الهوية والعزل والحفظ؛ وإلا يزيد عدد حالات التعارض وتسرب البيانات قبل وجود أساس موثوق. |

## القرار المقترح

استمر في بناء QIROX Build على مراحل، ولا تعلن تكافؤه مع Replit. ابدأ بمعالجة موثوقية الوكيل وعزل التشغيل، ثم اربط GitHub والنشر على أساس موارد مؤكدة. أجّل قواعد البيانات المُدارة والموصلات والتعاون الفوري إلى أن توجد حدود تكلفة وتشغيل وصلاحيات واختبارات متعددة المستخدمين.

### مراجع التنفيذ التي تمت مراجعتها

- واجهة المشاريع: `client/src/pages/SystemBuilder.tsx`
- واجهة المحرر والملفات والوكيل والأسرار وGitHub والنشر: `client/src/components/sandbox/`
- واجهات ومسارات البيئة والملفات والمعاينة: `server/sandbox-routes.ts`
- تشغيل الأوامر وسجل العمليات: `server/sandbox-runner.ts`
- وكيل التعديل والتحقق: `server/sandbox-agent.ts`
- نموذج المشروع والملف ومتغير البيئة والنشر: `server/models/sandbox.ts`
- عميل AI المشترك وQIROX AI Hub: `server/lib/openai-client.ts`, `server/routes.ts`
- موفرو النشر وضوابط السعة: `server/deployment-providers.ts`, `server/deployment-cloud.ts`
- أعلام الميزات: `server/infrastructure/feature-flags.ts`

## روابط وثائق Replit الرسمية

- [Replit Agent overview](https://docs.replit.com/features/agent/overview)
- [Replit App Testing](https://docs.replit.com/features/agent/app-testing)
- [Editor & Tools](https://docs.replit.com/features/editor/editor-and-tools)
- [Shell](https://docs.replit.com/features/workspace-tools/shell)
- [Console](https://docs.replit.com/features/workspace-tools/console)
- [Preview](https://docs.replit.com/features/editor/preview)
- [Ports](https://docs.replit.com/features/project-setup/ports)
- [Dependency Management](https://docs.replit.com/features/project-setup/dependency-management)
- [Developer Frameworks](https://docs.replit.com/features/project-setup/developer-frameworks)
- [Import from providers](https://docs.replit.com/build/import-from-providers)
- [Version control](https://docs.replit.com/learn/projects-and-artifacts/version-control)
- [Git interface](https://docs.replit.com/features/workspace-tools/git-interface)
- [Checkpoints and Rollbacks](https://docs.replit.com/features/version-control/checkpoints-and-rollbacks)
- [Deployment types](https://docs.replit.com/features/publishing/deployment-types)
- [Publishing](https://docs.replit.com/features/publishing/overview)
- [Monitoring deployments](https://docs.replit.com/features/publishing/monitoring-a-deployment)
- [Custom domains](https://docs.replit.com/features/publishing/custom-domains)
- [Secrets](https://docs.replit.com/core-concepts/project-editor/app-setup/secrets)
- [SQL Database](https://docs.replit.com/features/data-and-storage/sql-database)
- [Development and production databases](https://docs.replit.com/features/data-and-storage/development-and-production)
- [App Storage](https://docs.replit.com/features/data-and-storage/object-storage)
- [Agent Integrations](https://docs.replit.com/features/integrations/overview)
- [Connector setup](https://docs.replit.com/replitai/managing-connectors)
- [Invite teammates](https://docs.replit.com/build/invite-teammates)
- [Multiplayer](https://docs.replit.com/features/editor/user-settings)
