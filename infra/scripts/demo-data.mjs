#!/usr/bin/env node
// Emulator only: fills the billing demo's "Demo clinic" with things to look at, to try the agenda and the inbox by
// hand or to take screenshots:
//   - opening hours (Mon–Fri 09:00–13:00 and 14:00–18:00, Saturday morning) and a linked (fake) WhatsApp number;
//   - 3 services (one with a fixed deposit, one with a percentage) and 3 staff members;
//   - 12 appointments, today and tomorrow, confirmed, awaiting deposit and done;
//   - 4 WhatsApp conversations in French, Arabic and English: the assistant answering, one handed to the team that
//     needs attention, one unread, one answered by the owner.
// Names and phone numbers are made up. Run billing-demo first (it creates the owner and the business), while
// `pnpm dev` is up:
//
//   pnpm --filter @rdvia/infra billing-demo && pnpm --filter @rdvia/infra demo-data
//
// Running it again resets these collections. Never touches a real project: it sets the emulator hosts itself and
// refuses a project id not starting with "demo-".
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
const projectId = process.env.FIREBASE_PROJECT_ID ?? "demo-rdvia";
if (!projectId.startsWith("demo-")) {
  console.error(`Refusing project ${projectId}: demo-data only writes to the emulators (demo-* projects).`);
  process.exit(2);
}

const { initializeApp } = await import("firebase-admin/app");
const { getAuth } = await import("firebase-admin/auth");
const { getFirestore, Timestamp } = await import("firebase-admin/firestore");

initializeApp({ projectId });
const db = getFirestore();
const BUSINESS_ID = "billingDemo"; // created by billing-demo.mjs
const biz = db.doc(`businesses/${BUSINESS_ID}`);
const owner = await getAuth()
  .getUserByEmail("owner@example.test")
  .catch(() => null);
if (!owner || !(await biz.get()).exists) {
  console.error("No demo business yet: run `pnpm --filter @rdvia/infra billing-demo` first.");
  process.exit(1);
}
const ts = (ms) => Timestamp.fromMillis(ms);
const now = Date.now();
const MIN = 60_000;
const DAY = 86_400_000;

// Local midnight in the business timezone, Africa/Tunis (UTC+1 all year, no daylight saving time).
const tunisNow = new Date(now + 60 * MIN);
const midnight = Date.UTC(tunisNow.getUTCFullYear(), tunisNow.getUTCMonth(), tunisNow.getUTCDate()) - 60 * MIN;
const at = (dayOffset, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return midnight + dayOffset * DAY + (h * 60 + m) * MIN;
};

const day = [
  { start: "09:00", end: "13:00" },
  { start: "14:00", end: "18:00" },
];
await biz.set(
  {
    openingHours: { 1: day, 2: day, 3: day, 4: day, 5: day, 6: [{ start: "09:00", end: "13:00" }] },
    whatsapp: { phoneNumberId: "demo-number", displayPhone: "+216 71 000 000" },
    updatedAt: ts(now),
  },
  { merge: true },
);

for (const c of ["services", "staff", "clients", "appointments", "conversations"]) {
  await db.recursiveDelete(db.collection(`businesses/${BUSINESS_ID}/${c}`));
}

const services = {
  checkup: { name: { en: "Check-up", fr: "Contrôle", ar: "فحص دوري" }, durationMin: 30, bufferMin: 0, priceMillimes: 40_000, deposit: { type: "none" } },
  cleaning: { name: { en: "Cleaning", fr: "Détartrage", ar: "تنظيف الأسنان" }, durationMin: 45, bufferMin: 15, priceMillimes: 60_000, deposit: { type: "fixed", amountMillimes: 20_000 } },
  treatment: { name: { en: "Treatment", fr: "Soins", ar: "علاج" }, durationMin: 60, bufferMin: 15, priceMillimes: 90_000, deposit: { type: "percent", percent: 30 } },
};
for (const [id, s] of Object.entries(services)) {
  await db.doc(`businesses/${BUSINESS_ID}/services/${id}`).set({ ...s, active: true, updatedAt: ts(now) });
}

const staff = {
  amira: "Dr Amira Ben Salah",
  karim: "Dr Karim Trabelsi",
  sonia: "Sonia Gharbi",
};
for (const [id, name] of Object.entries(staff)) {
  await db.doc(`businesses/${BUSINESS_ID}/staff/${id}`).set({
    name,
    serviceIds: id === "sonia" ? ["checkup", "cleaning"] : ["checkup", "cleaning", "treatment"],
    hours: id === "sonia" ? { 1: day, 2: day, 3: day, 4: day, 5: day } : null,
    active: true,
    updatedAt: ts(now),
  });
}

const clients = {
  c1: ["Yasmine Haddad", "+21620000001", "fr"],
  c2: ["محمد الشريف", "+21620000002", "ar"],
  c3: ["Leila Mansour", "+21620000003", "fr"],
  c4: ["سلمى بن علي", "+21620000004", "ar"],
  c5: ["Nizar Jaziri", "+21620000005", "en"],
  c6: ["Ines Khelifi", "+21620000006", "fr"],
  c7: ["أنيس الهمامي", "+21620000007", "ar"],
};
for (const [id, [name, phone, lang]] of Object.entries(clients)) {
  await db.doc(`businesses/${BUSINESS_ID}/clients/${id}`).set({
    name,
    phone,
    preferredLanguage: lang,
    consent: { whatsapp: { granted: true, at: ts(now - 10 * DAY), source: "whatsapp" } },
    createdAt: ts(now - 10 * DAY),
    updatedAt: ts(now),
  });
}

const appts = [
  ["amira", "c1", "checkup", 0, "09:00", "completed", "checkup", "whatsapp"],
  ["amira", "c2", "treatment", 0, "10:00", "confirmed", "treatment", "voice"],
  ["amira", "c3", "cleaning", 0, "14:30", "pending_deposit", "cleaning", "whatsapp"],
  ["amira", "c7", "checkup", 0, "16:00", "confirmed", "checkup", "whatsapp"],
  ["karim", "c4", "treatment", 0, "09:30", "confirmed", "orthodontics", "whatsapp"],
  ["karim", "c5", "checkup", 0, "11:30", "confirmed", "checkup", "dashboard"],
  ["karim", "c6", "treatment", 0, "15:00", "confirmed", "emergency", "voice"],
  ["sonia", "c3", "cleaning", 0, "09:00", "completed", "cleaning", "whatsapp"],
  ["sonia", "c7", "cleaning", 0, "11:00", "confirmed", "cleaning", "whatsapp"],
  ["sonia", "c1", "cleaning", 0, "15:30", "confirmed", "cleaning", "whatsapp"],
  ["amira", "c5", "checkup", 1, "10:00", "confirmed", "checkup", "whatsapp"],
  ["karim", "c2", "treatment", 1, "14:00", "confirmed", "treatment", "whatsapp"],
];
let n = 0;
for (const [staffId, clientId, serviceId, d, time, status, reason, channel] of appts) {
  const s = services[serviceId];
  const start = at(d, time);
  const end = start + s.durationMin * MIN;
  await db.doc(`businesses/${BUSINESS_ID}/appointments/a${++n}`).set({
    clientId,
    clientName: clients[clientId][0],
    serviceId,
    staffId,
    startAt: ts(start),
    endAt: ts(end),
    blockedUntil: ts(end + s.bufferMin * MIN),
    status,
    reasonCategory: reason,
    channel,
    createdBy: channel === "dashboard" ? { type: "member", uid: owner.uid } : { type: "ai" },
    lockIds: [],
    deposit:
      status === "pending_deposit"
        ? { amountMillimes: 20_000, holdUntil: ts(now + 2 * 60 * MIN), paymentId: null, paidAt: null }
        : null,
    createdAt: ts(now - DAY),
    updatedAt: ts(now),
  });
}

// Conversations: [id, clientId, mode, needsAttention, handoffReason, unread, messages[[minsAgo, sender, text]]]
const convs = [
  ["conv1", "c3", "ai", false, null, 0, [
    [42, "client", "Bonjour, vous avez une place pour un détartrage aujourd'hui ?"],
    [41, "ai", "Bonjour Leila ! Oui, Dr Ben Salah est libre à 14h30. Je vous la réserve ?"],
    [39, "client", "Oui parfait"],
    [38, "ai", "C'est noté pour aujourd'hui à 14h30. Un acompte de 20 TND confirme le rendez-vous : je vous envoie le lien de paiement."],
  ]],
  ["conv2", "c4", "human", true, "client_request", 2, [
    [130, "client", "السلام عليكم، عندي موعد مع الدكتور كريم اليوم"],
    [129, "ai", "وعليكم السلام سلمى، موعدك اليوم على الساعة 9:30 مع الدكتور كريم الطرابلسي."],
    [20, "client", "نحب نحكي مع حد من العيادة على الفاتورة من فضلك"],
    [19, "ai", "حاضر، سأحوّل طلبك إلى فريق العيادة وسيردّون عليك قريبًا."],
  ]],
  ["conv3", "c7", "ai", false, null, 1, [
    [300, "client", "مرحبا، نحب موعد تنظيف الأسنان"],
    [299, "ai", "مرحبا أنيس، عندنا مكان اليوم على الساعة 11:00 مع سنية. يناسبك؟"],
    [297, "client", "باهي، شكرا"],
    [296, "ai", "تم الحجز اليوم على الساعة 11:00. سأرسل لك تذكيرًا قبل ساعتين."],
    [5, "client", "نجم نجي ربع ساعة قبل؟"],
  ]],
  ["conv4", "c5", "human", false, null, 0, [
    [1500, "client", "Hi, can I move my check-up to tomorrow morning?"],
    [1499, "ai", "Sure, Nizar. Dr Ben Salah is free tomorrow at 10:00. Shall I move it?"],
    [1497, "client", "Yes please, and is parking available?"],
    [1490, "member", "Hi Nizar, this is the clinic. Yes, there is free parking behind the building. See you tomorrow at 10:00."],
  ]],
];
for (const [id, clientId, mode, needsAttention, handoffReason, unread, msgs] of convs) {
  const [name, phone] = clients[clientId];
  const last = msgs[msgs.length - 1];
  const lastIn = [...msgs].reverse().find((m) => m[1] === "client");
  const ref = db.doc(`businesses/${BUSINESS_ID}/conversations/${id}`);
  await ref.set({
    channel: "whatsapp",
    clientPhone: phone,
    clientUserId: null,
    profileName: name,
    clientId,
    mode,
    needsAttention,
    handoffReason,
    lastInboundAt: ts(now - lastIn[0] * MIN),
    lastInboundMessageId: null,
    lastMessageAt: ts(now - last[0] * MIN),
    lastMessagePreview: last[2].slice(0, 120),
    lastMessageDirection: last[1] === "client" ? "in" : "out",
    unreadCount: unread,
    createdAt: ts(now - msgs[0][0] * MIN),
    updatedAt: ts(now),
  });
  let i = 0;
  for (const [ago, who, text] of msgs) {
    const inbound = who === "client";
    await ref.collection("messages").doc(`m${String(++i).padStart(2, "0")}`).set({
      direction: inbound ? "in" : "out",
      sender: who === "member" ? { type: "member", uid: owner.uid } : { type: who },
      kind: "text",
      text,
      template: null,
      providerType: "text",
      status: inbound ? "received" : "read",
      error: null,
      createdAt: ts(now - ago * MIN),
      updatedAt: ts(now - ago * MIN),
      expireAt: ts(now + 180 * DAY),
    });
  }
}
console.log(`Demo data ready on the emulators (project ${projectId}, business ${BUSINESS_ID}):
  owner@example.test / secret123  → http://127.0.0.1:5173/app/agenda and /app/inbox`);
