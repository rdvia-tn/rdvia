/* Rdvia — all visible copy lives here. Edit text, never markup.
   Keys used in index.html via data-i18n / data-i18n-placeholder / data-i18n-aria-label.
   Arrays (stats, steps, testimonials, businessTypes) are rendered by script.js. */
window.I18N = {
  en: {
    metaTitle: "Rdvia: your AI receptionist for calls & WhatsApp, 24/7",
    metaDescription: "Rdvia answers every call and WhatsApp message, books appointments, sends reminders and collects deposits for clinics, dentists, salons, garages and gyms in Tunisia. Join the early-access list.",
    langLabel: "Language",
    tagline: "Your AI receptionist, always on.",
    cta: "Get early access",
    ctaShort: "Early access",
    headline: "Never miss a booking again: your AI receptionist answers every call and WhatsApp, 24/7",
    sub: "Rdvia books appointments, sends reminders and collects deposits for clinics, dentists, salons, garages and gyms. No receptionist to hire.",
    trust: "Free to join · No credit card · Launching soon",
    chatLabel: "Example conversation",
    chat: [
      { from: "client", text: "Hi! Any slot tomorrow for a cleaning?" },
      { from: "bot", text: "Yes 👍 10:00 or 15:30?" },
      { from: "client", text: "15:30 please" },
      { from: "bot", text: "Booked ✓ I'll remind you the day before." }
    ],
    chatTime: "23:47",
    statsLabel: "Industry research",
    stats: [
      { value: "62%", text: "of inbound calls to small businesses go unanswered" },
      { value: "32%", text: "of calls missed by healthcare practices" },
      { value: "15–20%", text: "average no-show rate in dental practices" },
      { value: "25%", text: "fewer missed appointments when patients get reminders" }
    ],
    statsNote: "International benchmarks, not Tunisian data.",
    howTitle: "How it works",
    steps: [
      { title: "Connect your number", text: "Link your phone line and WhatsApp in minutes." },
      { title: "Rdvia answers and books", text: "Clients call or message; Rdvia replies in their language and fills your agenda." },
      { title: "Fewer no-shows, deposits paid", text: "Automatic reminders and deposits keep clients coming." }
    ],
    testimonialsLabel: "Early feedback",
    testimonialsNote: "Sample quotes, to be replaced with real interview quotes.",
    testimonials: [
      { quote: "Half my day is answering the phone between patients. If something took calls and WhatsApp for me, I'd finally focus on the chair.", who: "Dr. Sana", role: "Dentist, Tunis" },
      { quote: "Clients book on WhatsApp at midnight, and I only reply the next morning. Half of them have already booked somewhere else by then.", who: "Ines", role: "Salon owner, Sousse" },
      { quote: "People sign up, then disappear. A reminder plus a small deposit would change how many actually show up.", who: "Karim", role: "Gym manager, Ariana" }
    ],
    formTitle: "Join the early-access list",
    fWhatsapp: "WhatsApp number",
    fWhatsappHint: "International format, e.g.",
    fType: "Business type",
    fTypePlaceholder: "Choose your business",
    businessTypes: { clinic: "Clinic", dentist: "Dentist", salon: "Beauty salon", garage: "Garage", gym: "Gym" },
    fName: "Business name",
    fEmail: "Email",
    optional: "optional",
    fNamePlaceholder: "e.g. Cabinet Dentaire El Menzah",
    fEmailPlaceholder: "you@example.com",
    sending: "Sending…",
    errWhatsappRequired: "Please enter your WhatsApp number.",
    errWhatsappFormat: "Use international format: + then country code and number.",
    errTypeRequired: "Please choose your business type.",
    errEmail: "This email doesn't look right.",
    errSubmit: "Something went wrong. Please try again in a moment.",
    successTitle: "You're on the list!",
    successText: "We'll message you on WhatsApp.",
    footerContact: "Contact",
    footerPrivacy: "Your contact details are used only to notify you at launch. No spam, no sharing.",
    footerRights: "All rights reserved."
  },

  fr: {
    metaTitle: "Rdvia : votre réceptionniste IA pour appels et WhatsApp, 24h/24",
    metaDescription: "Rdvia répond à chaque appel et message WhatsApp, prend les rendez-vous, envoie les rappels et encaisse les acomptes pour cliniques, dentistes, salons, garages et salles de sport en Tunisie. Rejoignez la liste d'accès.",
    langLabel: "Langue",
    tagline: "Votre réceptionniste IA, toujours là.",
    cta: "Rejoindre la liste d'accès",
    ctaShort: "Accès anticipé",
    headline: "Ne perdez plus aucun rendez-vous : votre réceptionniste IA répond à chaque appel et message WhatsApp, 24h/24",
    sub: "Rdvia prend les rendez-vous, envoie les rappels et encaisse les acomptes pour cliniques, dentistes, salons, garages et salles de sport. Sans recruter de réceptionniste.",
    trust: "Gratuit · Sans carte bancaire · Lancement prochain",
    chatLabel: "Exemple de conversation",
    chat: [
      { from: "client", text: "Bonsoir, un créneau demain pour un détartrage ?" },
      { from: "bot", text: "Oui 👍 10h ou 15h30 ?" },
      { from: "client", text: "15h30 svp" },
      { from: "bot", text: "C'est réservé ✓ Je vous envoie un rappel la veille." }
    ],
    chatTime: "23:47",
    statsLabel: "Études du secteur",
    stats: [
      { value: "62 %", text: "des appels entrants des petites entreprises restent sans réponse" },
      { value: "32 %", text: "des appels manqués dans les structures de santé" },
      { value: "15–20 %", text: "taux moyen de rendez-vous non honorés chez les dentistes" },
      { value: "25 %", text: "de rendez-vous manqués en moins grâce aux rappels" }
    ],
    statsNote: "Références internationales, pas de données tunisiennes.",
    howTitle: "Comment ça marche",
    steps: [
      { title: "Connectez votre numéro", text: "Reliez votre ligne et WhatsApp en quelques minutes." },
      { title: "Rdvia répond et réserve", text: "Vos clients appellent ou écrivent ; Rdvia répond dans leur langue et remplit votre agenda." },
      { title: "Moins d'absences, acomptes encaissés", text: "Rappels automatiques et acomptes pour des clients au rendez-vous." }
    ],
    testimonialsLabel: "Premiers retours",
    testimonialsNote: "Citations d'exemple, à remplacer par de vraies citations d'entretiens.",
    testimonials: [
      { quote: "La moitié de ma journée, je réponds au téléphone entre deux patients. Si quelque chose gérait les appels et WhatsApp à ma place, je pourrais enfin me concentrer sur le fauteuil.", who: "Dr Sana", role: "Dentiste, Tunis" },
      { quote: "Les clientes réservent sur WhatsApp à minuit, et je ne réponds que le lendemain matin. La moitié a déjà réservé ailleurs entre-temps.", who: "Ines", role: "Gérante de salon, Sousse" },
      { quote: "Les gens s'inscrivent, puis disparaissent. Un rappel et un petit acompte changeraient vraiment le nombre de personnes qui viennent.", who: "Karim", role: "Gérant de salle de sport, Ariana" }
    ],
    formTitle: "Rejoignez la liste d'accès anticipé",
    fWhatsapp: "Numéro WhatsApp",
    fWhatsappHint: "Format international, ex.",
    fType: "Type d'activité",
    fTypePlaceholder: "Choisissez votre activité",
    businessTypes: { clinic: "Clinique", dentist: "Dentiste", salon: "Salon de beauté", garage: "Garage", gym: "Salle de sport" },
    fName: "Nom de l'établissement",
    fEmail: "E-mail",
    optional: "facultatif",
    fNamePlaceholder: "ex. Cabinet Dentaire El Menzah",
    fEmailPlaceholder: "vous@exemple.com",
    sending: "Envoi…",
    errWhatsappRequired: "Indiquez votre numéro WhatsApp.",
    errWhatsappFormat: "Format international : + puis indicatif et numéro.",
    errTypeRequired: "Choisissez votre type d'activité.",
    errEmail: "Cet e-mail ne semble pas valide.",
    errSubmit: "Une erreur est survenue. Réessayez dans un instant.",
    successTitle: "Vous êtes sur la liste !",
    successText: "Nous vous écrirons sur WhatsApp.",
    footerContact: "Contact",
    footerPrivacy: "Vos coordonnées servent uniquement à vous prévenir du lancement. Pas de spam, aucun partage.",
    footerRights: "Tous droits réservés."
  },

  ar: {
    metaTitle: "Rdvia: موظف الاستقبال الذكي للمكالمات وواتساب، على مدار الساعة",
    metaDescription: "Rdvia يردّ على كل مكالمة ورسالة واتساب، يحجز المواعيد، يرسل التذكيرات ويحصّل العربون للعيادات وأطباء الأسنان والصالونات والكراجات والنوادي الرياضية في تونس. سجّل في قائمة الوصول المبكر.",
    langLabel: "اللغة",
    tagline: "موظف الاستقبال الذكي، دائمًا في الخدمة",
    cta: "احصل على وصول مبكر",
    ctaShort: "وصول مبكر",
    headline: "لا تخسر أي موعد بعد اليوم: موظف الاستقبال الذكي يردّ على كل مكالمة ورسالة واتساب، على مدار الساعة",
    sub: "Rdvia يحجز المواعيد، يرسل التذكيرات ويحصّل العربون للعيادات وأطباء الأسنان والصالونات والكراجات والنوادي الرياضية، دون الحاجة لتوظيف موظف استقبال.",
    trust: "مجاني · بدون بطاقة بنكية · الإطلاق قريبًا",
    chatLabel: "مثال على محادثة",
    chat: [
      { from: "client", text: "مساء الخير، فما موعد غدوة لتنظيف الأسنان؟" },
      { from: "bot", text: "نعم 👍 الساعة 10:00 أو 15:30؟" },
      { from: "client", text: "15:30 من فضلك" },
      { from: "bot", text: "تم الحجز ✓ سأرسل لك تذكيرًا قبل يوم." }
    ],
    chatTime: "23:47",
    statsLabel: "أبحاث القطاع",
    stats: [
      { value: "62%", text: "من المكالمات الواردة للأعمال الصغيرة لا يُردّ عليها" },
      { value: "32%", text: "من المكالمات تفوت على المؤسسات الصحية" },
      { value: "15–20%", text: "متوسط نسبة التغيّب عن المواعيد في عيادات الأسنان" },
      { value: "25%", text: "انخفاض في المواعيد الضائعة بفضل التذكيرات" }
    ],
    statsNote: "مؤشرات دولية، وليست بيانات تونسية.",
    howTitle: "كيف يعمل",
    steps: [
      { title: "اربط رقمك", text: "اربط خطك الهاتفي وواتساب في دقائق." },
      { title: "Rdvia يردّ ويحجز", text: "العميل يتصل أو يراسل، وRdvia يردّ بلغته ويملأ جدولك." },
      { title: "غياب أقل، عربون مدفوع", text: "تذكيرات تلقائية وعربون يضمنان حضور العملاء." }
    ],
    testimonialsLabel: "آراء أولية",
    testimonialsNote: "اقتباسات نموذجية، ستُستبدل باقتباسات حقيقية من المقابلات.",
    testimonials: [
      { quote: "نصف يومي أقضيه في الرد على الهاتف بين مريض وآخر. لو كان هناك من يتولى المكالمات وواتساب عني، لتفرغت أخيرًا لعملي على الكرسي.", who: "د. سناء", role: "طبيبة أسنان، تونس" },
      { quote: "الحريفات يحجزن على واتساب في منتصف الليل، ولا أردّ إلا في الصباح. نصفهن يكنّ قد حجزن في مكان آخر.", who: "إيناس", role: "صاحبة صالون، سوسة" },
      { quote: "الناس يسجّلون ثم يختفون. تذكير مع عربون صغير سيغيّر فعلًا عدد من يحضرون.", who: "كريم", role: "مدير نادٍ رياضي، أريانة" }
    ],
    formTitle: "سجّل في قائمة الوصول المبكر",
    fWhatsapp: "رقم واتساب",
    fWhatsappHint: "بالصيغة الدولية، مثال:",
    fType: "نوع النشاط",
    fTypePlaceholder: "اختر نوع نشاطك",
    businessTypes: { clinic: "عيادة", dentist: "طبيب أسنان", salon: "صالون تجميل", garage: "كراج", gym: "نادٍ رياضي" },
    fName: "اسم المؤسسة",
    fEmail: "البريد الإلكتروني",
    optional: "اختياري",
    fNamePlaceholder: "مثال: عيادة أسنان المنزه",
    fEmailPlaceholder: "you@example.com",
    sending: "جارٍ الإرسال…",
    errWhatsappRequired: "يرجى إدخال رقم واتساب.",
    errWhatsappFormat: "استعمل الصيغة الدولية: + ثم رمز البلد والرقم.",
    errTypeRequired: "يرجى اختيار نوع النشاط.",
    errEmail: "يبدو أن البريد الإلكتروني غير صحيح.",
    errSubmit: "حدث خطأ. حاول مرة أخرى بعد قليل.",
    successTitle: "أنت الآن في القائمة!",
    successText: "سنراسلك على واتساب.",
    footerContact: "اتصل بنا",
    footerPrivacy: "نستعمل بياناتك فقط لإعلامك عند الإطلاق. بدون رسائل مزعجة وبدون مشاركة.",
    footerRights: "جميع الحقوق محفوظة."
  }
};
