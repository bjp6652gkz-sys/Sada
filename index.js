/* ===== دوال السيرفر لتطبيق صدى =====
   كل ما يخص الرصيد (كوينز/ألماس/خبرة) يمر من هنا فقط.
   التطبيق ما يكتب هذي الحقول مباشرة (القواعد تمنعه). */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const OPTS = { region: 'europe-west1', maxInstances: 20 };

/* لازم تطابق قيم التطبيق */
const GIFTS = [
  ['hot','🌹','وردة',10],['hot','❤️','قلب',20],['hot','👏','تصفيق',5],['hot','🍦','آيس كريم',15],['hot','☕','قهوة',20],['hot','🥤','عصير',12],['hot','🎈','بالون',30],['hot','🧸','دبدوب',50],['hot','🔥','نار',40],['hot','⭐','نجمة',25],['hot','🍀','حظ سعيد',35],['hot','🎤','مايك ذهبي',99],
  ['love','🍓','فراولة',30],['love','💋','قبلة',45],['love','🍫','شوكولاتة',60],['love','🫶','حب',70],['love','🌷','توليب',80],['love','💌','رسالة حب',99],['love','💐','باقة ورد',150],['love','🕊️','حمامة سلام',180],['love','💘','سهم الحب',199],['love','🌙','قمر',250],['love','💍','خاتم',299],['love','💞','قلبان',400],
  ['pet','🦋','فراشة',60],['pet','🐼','باندا',300],['pet','🐬','دولفين',350],['pet','🐪','جمل',400],['pet','🐯','نمر',450],['pet','🦁','أسد',500],['pet','🦅','صقر',600],['pet','🐎','حصان أصيل',700],['pet','🦚','طاووس',800],['pet','🐘','فيل',900],['pet','🦄','يونيكورن',1200],['pet','🐉','تنين',1500],
  ['lux','🚗','سيارة فاخرة',500],['lux','⌚','ساعة فاخرة',900],['lux','🏎️','سيارة سباق',1500],['lux','💎','ألماسة نادرة',2000],['lux','🚁','مروحية',2200],['lux','🚀','صاروخ',2500],['lux','✈️','طائرة خاصة',3000],['lux','🛥️','يخت',4000],['lux','🏰','قصر',5000],['lux','👑','تاج ملكي',5000],['lux','🏝️','جزيرة',8000],['lux','🌌','المجرة',10000],
  ['party','🎁','صندوق هدية',90],['party','🎊','قصاصات',100],['party','🎉','احتفال',120],['party','🎂','كعكة',180],['party','🎷','ساكسفون',220],['party','🎻','كمان',240],['party','🪩','كرة ديسكو',260],['party','🎆','ألعاب نارية',300],['party','🌈','قوس قزح',350],['party','🏆','كأس',800]
];
const TASKS = [20, 15, 25, 40];            /* خبرة كل مهمة */
const PACKS = [100, 500, 1000, 5000];      /* باقات الشحن المسموحة */
const COIN_PER_DIAMOND = 0.7;
const MAX_QTY = 66;

/* ===== أدوات ===== */
const fail = (code, msg) => new HttpsError(code, msg);

function uidOf(req) {
  if (!req.auth) throw fail('unauthenticated', 'سجّل الدخول أولاً');
  return req.auth.uid;
}
const isInt = (v) => Number.isInteger(v);
const can = (u, k) => u.role === 'admin' || (u.role === 'mod' && u.perms && u.perms[k] === true);

async function loadUser(uid) {
  const s = await db.doc(`users/${uid}`).get();
  if (!s.exists) throw fail('not-found', 'الحساب غير موجود');
  const u = s.data();
  if (u.banned) throw fail('permission-denied', 'حسابك محظور');
  return u;
}
const logLine = (u, t) => [t, ...(u.log || [])].slice(0, 15);
const logMod = (by, byName, a, to) =>
  db.collection('modlog').add({ by, byName: byName || '', a, to: to || '', at: Date.now() }).catch(() => {});

/* ===== إرسال هدية ===== */
exports.sendGift = onCall(OPTS, async (req) => {
  const uid = uidOf(req);
  const { k, q, to, ctx, rid } = req.data || {};
  if (!isInt(k) || k < 0 || k >= GIFTS.length) throw fail('invalid-argument', 'هدية غير صالحة');
  if (!isInt(q) || q < 1 || q > MAX_QTY) throw fail('invalid-argument', 'كمية غير صالحة');
  if (typeof to !== 'string' || !to || to === uid) throw fail('invalid-argument', 'مستلم غير صالح');
  if (ctx !== 'room' && ctx !== 'chat') throw fail('invalid-argument', 'سياق غير صالح');

  const g = GIFTS[k];
  const emoji = g[1], gname = g[2], tot = g[3] * q;
  const qs = q > 1 ? ' ×' + q : '';

  const sRef = db.doc(`users/${uid}`);
  const rRef = db.doc(`users/${to}`);
  let sName = '', rName = '';

  await db.runTransaction(async (tx) => {
    const [s, r] = await Promise.all([tx.get(sRef), tx.get(rRef)]);
    if (!s.exists) throw fail('not-found', 'الحساب غير موجود');
    if (!r.exists) throw fail('not-found', 'المستلم غير موجود');
    const sd = s.data(), rd = r.data();
    if (sd.banned) throw fail('permission-denied', 'حسابك محظور');
    if (sd.muted) throw fail('permission-denied', 'أنت مكتوم من الإدارة');
    if ((sd.coins || 0) < tot) throw fail('failed-precondition', 'رصيدك غير كافٍ');
    sName = sd.name || '';
    rName = rd.name || '';
    tx.update(sRef, {
      coins: FV.increment(-tot),
      log: logLine(sd, `هدية ${gname}${qs} إلى ${rName}: −${tot} كوين`),
    });
    tx.update(rRef, { diamonds: FV.increment(tot) });
  });

  const text = `${sName} أهدى ${rName} ${emoji} ${gname}${qs}`;
  const gift = { e: emoji, tot };

  try {
    if (ctx === 'room') {
      if (typeof rid !== 'string' || !rid) return { tot };
      const roomRef = db.doc(`rooms/${rid}`);
      if ((await roomRef.get()).exists) {
        await roomRef.collection('msgs').add({ from: uid, name: sName, x: text, gift, at: Date.now() });
        const seats = await roomRef.collection('seats').where('uid', '==', to).get();
        await Promise.all(seats.docs.map((d) => d.ref.update({ g: FV.increment(tot) })));
      }
    } else {
      const cid = [uid, to].sort().join('_');
      const cRef = db.doc(`chats/${cid}`);
      await cRef.set(
        {
          members: [uid, to],
          names: { [uid]: sName, [to]: rName },
          last: text,
          lastAt: Date.now(),
          count: FV.increment(1),
          unread: { [to]: FV.increment(1) },
        },
        { merge: true }
      );
      await cRef.collection('msgs').add({ from: uid, x: text, gift, at: Date.now() });
    }
  } catch (e) {
    /* الرصيد انتقل بنجاح؛ فشل الرسالة ما يلغي الهدية */
    console.error('gift message failed', e);
  }
  return { tot };
});

/* ===== فك الألماس إلى كوينز ===== */
exports.exchangeDiamonds = onCall(OPTS, async (req) => {
  const uid = uidOf(req);
  const d = (req.data || {}).d;
  if (!isInt(d) || d < 1 || d > 1e9) throw fail('invalid-argument', 'عدد غير صالح');
  const c = Math.floor(d * COIN_PER_DIAMOND);
  if (c < 1) throw fail('invalid-argument', 'الكمية صغيرة جداً');

  const ref = db.doc(`users/${uid}`);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw fail('not-found', 'الحساب غير موجود');
    const u = s.data();
    if (u.banned) throw fail('permission-denied', 'حسابك محظور');
    if ((u.diamonds || 0) < d) throw fail('failed-precondition', 'ماساتك أقل من ذلك');
    tx.update(ref, {
      diamonds: FV.increment(-d),
      coins: FV.increment(c),
      log: logLine(u, `فك ${d} ألماسة إلى ${c} كوين`),
    });
  });
  return { c };
});

/* ===== استلام مهمة ===== */
exports.claimTask = onCall(OPTS, async (req) => {
  const uid = uidOf(req);
  const i = (req.data || {}).i;
  if (!isInt(i) || i < 0 || i >= TASKS.length) throw fail('invalid-argument', 'مهمة غير صالحة');

  const ref = db.doc(`users/${uid}`);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw fail('not-found', 'الحساب غير موجود');
    const u = s.data();
    if (u.banned) throw fail('permission-denied', 'حسابك محظور');
    if ((u.done || []).includes(i)) throw fail('failed-precondition', 'استلمتها من قبل');
    tx.update(ref, { done: FV.arrayUnion(i), xp: FV.increment(TASKS[i]) });
  });
  return { ok: true };
});

/* ===== مراجعة طلب شحن (مدير أو مشرف بصلاحية الشحن) ===== */
exports.reviewTopup = onCall(OPTS, async (req) => {
  const uid = uidOf(req);
  const { tid, ok } = req.data || {};
  if (typeof tid !== 'string' || !tid) throw fail('invalid-argument', 'طلب غير صالح');

  const me = await loadUser(uid);
  if (!can(me, 'top')) throw fail('permission-denied', 'ليست لديك صلاحية');

  const tRef = db.doc(`topups/${tid}`);
  let info = null;
  await db.runTransaction(async (tx) => {
    const t = await tx.get(tRef);
    if (!t.exists) throw fail('not-found', 'الطلب غير موجود');
    const td = t.data();
    if (td.status !== 'pending') throw fail('failed-precondition', 'تمت معالجته مسبقاً');
    if (td.uid === uid && me.role !== 'admin') throw fail('permission-denied', 'لا يمكنك مراجعة طلبك بنفسك');
    if (ok) {
      if (!PACKS.includes(td.coins)) throw fail('failed-precondition', 'باقة غير صالحة');
      tx.update(db.doc(`users/${td.uid}`), { coins: FV.increment(td.coins) });
    }
    tx.update(tRef, { status: ok ? 'done' : 'rejected', by: uid, doneAt: Date.now() });
    info = td;
  });
  await logMod(uid, me.name, `topup ${ok ? 'ok' : 'no'} ${info.coins}`, info.uid);
  return { ok: true };
});

/* ===== تعديل رصيد يدوي (مدير فقط) ===== */
exports.adminAdjust = onCall(OPTS, async (req) => {
  const uid = uidOf(req);
  const { uid: target, field, n } = req.data || {};
  if (!['coins', 'diamonds', 'xp'].includes(field)) throw fail('invalid-argument', 'حقل غير صالح');
  if (!isInt(n) || n === 0 || Math.abs(n) > 1e7) throw fail('invalid-argument', 'كمية غير صالحة');
  if (typeof target !== 'string' || !target) throw fail('invalid-argument', 'مستخدم غير صالح');

  const me = await loadUser(uid);
  if (me.role !== 'admin') throw fail('permission-denied', 'ليست لديك صلاحية');

  const ref = db.doc(`users/${target}`);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw fail('not-found', 'المستخدم غير موجود');
    if ((s.data()[field] || 0) + n < 0) throw fail('failed-precondition', 'الرصيد لا يكفي للخصم');
    tx.update(ref, { [field]: FV.increment(n) });
  });
  await logMod(uid, me.name, `${field} ${n}`, target);
  return { ok: true };
});
