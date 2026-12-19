/* Wi-Fi Remote — the web app for iPhone, iPad, Android and any browser.
   Served by the PC program itself; it talks only to the PC it was loaded from. No libraries.
   Layout: a home page of big tiles (like the phone's control centre) and a page for each tool. */
"use strict";
(() => {
  // older WebViews (an Android phone that never updated it, iOS 14) lack this one
  if (!Element.prototype.replaceChildren) {
    Element.prototype.replaceChildren = function (...nodes) {
      while (this.lastChild) this.removeChild(this.lastChild);
      this.append(...nodes);
    };
  }

  // ------------------------------------------------------------------ helpers
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /** Build an element: h("div", {class: "x", onclick: fn}, "text", child) — text is always set as text. */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "text") el.textContent = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) {
      if (kid === undefined || kid === null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const store = {
    get(k, d = null) { try { const v = localStorage.getItem("wr." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("wr." + k, JSON.stringify(v)); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem("wr." + k); } catch { /* ignore */ } },
  };

  const UA = navigator.userAgent;
  const IS_IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  const IS_ANDROID = /Android/.test(UA);
  const IN_APP = typeof window.WRApp !== "undefined" || /WifiRemoteApp\//.test(UA);  // the Android app (v2 or v3)
  const APP_VER = (UA.match(/WifiRemoteApp\/(\d+)\.(\d+)/) || []).slice(1).map(Number);  // [2, 2], [3, 0]…
  // v2.2 and later (v2 and v3 in one app), and v3: the app's own QR camera and full screen, through wifiremote:// links
  const APP_V3 = APP_VER.length === 2 && (APP_VER[0] > 2 || (APP_VER[0] === 2 && APP_VER[1] >= 2));
  const APP_CAM = APP_VER.length === 2 && (APP_VER[0] > 2 || (APP_VER[0] === 2 && APP_VER[1] >= 3));
  const STANDALONE = IN_APP || navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

  function defaultName() {
    if (/iPad/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1)) return "iPad";
    if (/iPhone/.test(UA)) return "iPhone";
    const m = UA.match(/Android [\d.]+; ([^;)]+)/);
    const model = m ? m[1].replace(/\s+Build\/.*$/, "").trim() : "";  // inside an app: "SM-A075F Build/CP2A..."
    if (model.length > 2) return model.slice(0, 28);
    if (IS_ANDROID) return "Android";
    if (/Mac/.test(UA)) return "Mac";
    if (/Windows/.test(UA)) return "Windows";
    return "Browser";
  }

  function deviceKey() {
    let k = store.get("key");
    if (!k) {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      k = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      store.set("key", k);
    }
    return k;
  }

  // ------------------------------------------------------------------ words (Arabic / English)
  const T = {
    ar: {
      "brand": "ريموت",
      "boot.wait": "يتصل بالكمبيوتر…",
      "pair.lead": "اربط جوالك بالكمبيوتر",
      "pair.step1": "شغّل البرنامج في الكمبيوتر",
      "pair.step2": "امسح الرمز أو اكتب الرقم",
      "pair.step2_sub": "الرقم يطلع في نافذة البرنامج",
      "pair.step2_app": "اكتب الرقم اللي في نافذة البرنامج",
      "pair.step2_app_sub": "ست خانات، ويتغير بعد كل استخدام",
      "pair.scan": "امسح رمز QR",
      "pair.scan_sub": "افتح كاميرا الجوال ووجهها على الرمز",
      "pair.scan_sub_app": "اضغط هنا ووجّه الكاميرا على الرمز",
      "pair.scan_title": "كيف أمسح الرمز؟",
      "pair.scan_help": "افتح تطبيق الكاميرا في جوالك (مو هذي الصفحة) ووجهها على رمز QR في شاشة الكمبيوتر، ثم اضغط الرابط اللي يطلع. يفتح الريموت متصل على طول.\n\nفي الآيفون الكاميرا العادية تقرأ الرمز، وفي أندرويد الكاميرا أو عدسة قوقل.",
      "pair.or": "أو اكتب الرقم",
      "pair.code_label": "رقم الاقتران",
      "pair.found": "لقيت الكمبيوتر: {pc}",
      "pair.net": "نفس الشبكة",
      "pair.net_sub": "الجوال والكمبيوتر على نفس الواي فاي أو نقطة الاتصال",
      "pair.connect": "اتصال",
      "pair.linking": "يربط…",
      "pair.bad_code": "اكتب الرقم كامل: ست خانات",
      "pair.full": "الكمبيوتر وصل لأكثر عدد من الأجهزة. اختر جهاز يأخذ هذا الجوال مكانه:",
      "pair.have_pin": "اقترنت قبل وعندي رمز PIN",
      "pin.title": "أهلا من جديد",
      "pin.lead": "انقطع الاتصال، اكتب رمز PIN وترجع",
      "pin.pc_sub": "هذا الجوال مسجل عليه، ما تحتاج رقم جديد",
      "pin.name": "اسم الجوال",
      "pin.pin": "رمز PIN",
      "pin.show": "إظهار الرمز",
      "pin.forgot": "نسيت الرمز؟ اقترن من جديد برقم الكمبيوتر",
      "pin.go": "اتصال",
      "pin.use_code": "اقتران كجهاز جديد",
      "done.title": "تم الاتصال بـ {pc}",
      "done.lead": "اسم هذا الجوال «{name}». ما تحتاج رمز مرة ثانية على هذا الجوال.",
      "done.start": "ابدأ",
      "install.label": "أضفه للشاشة الرئيسية",
      "install.ios1": "في سفاري اضغط زر المشاركة",
      "install.ios2": "اختر «إضافة إلى الشاشة الرئيسية» ثم «إضافة»",
      "install.ios3": "افتح الريموت من الأيقونة الجديدة، ويبقى مقترن",
      "install.android": "في كروم افتح القائمة ⋮ واختر «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق».",
      "home.screen": "الشاشة", "home.pad": "لوحة اللمس", "home.keys": "الكتابة", "home.terminal": "الطرفية",
      "home.media": "الوسائط", "home.media_sub": "شغّل أو أوقف",
      "home.volume": "الصوت", "home.muted": "مكتوم", "home.mouse": "الماوس",
      "home.files": "الملفات", "home.game": "لعب", "home.notify": "نبهني", "home.devices": "الأجهزة",
      "home.ask": "المساعد", "home.ask_sub": "اطلب أي شي، مثل: افتح التنزيلات",
      "home.webcam": "كاميرا الجوال", "home.webcam_sub": "كويب كام للكمبيوتر في الاجتماعات",
      "home.slide_tip": "اسحب لفوق أو تحت",
      "net.via": "متصل عبر {net}", "net.ok": "متصل", "net.off": "انقطع الاتصال، اضغط وأحاول",
      "media.previous": "السابق", "media.play_pause": "تشغيل أو إيقاف", "media.next": "التالي",
      "media.volume_down": "خفض الصوت", "media.mute": "كتم الصوت", "media.volume_up": "رفع الصوت",
      "pad.title": "لوحة اللمس",
      "pad.hint": "إصبع للتحريك ونقرة للضغط. إصبعين للتمرير، ونقرة بإصبعين للزر اليمين",
      "pad.left": "يسار", "pad.right": "يمين", "pad.hold": "تثبيت", "pad.play": "تشغيل",
      "pad.dragging": "سحب", "pad.holding": "الزر مضغوط",
      "keys.title": "الكتابة", "keys.open_keyboard": "افتح لوحة المفاتيح",
      "keys.placeholder": "اكتب هنا…",
      "keys.live": "مباشر", "keys.send_mode": "عند الإرسال", "keys.send": "إرسال", "keys.clear": "مسح",
      "keys.hint_live": "يطلع في الكمبيوتر وأنت تكتب", "keys.hint_send": "اكتب النص كامل ثم اضغط إرسال",
      "keys.more": "اختصارات أكثر", "keys.clipboard": "الحافظة",
      "sc.copy": "نسخ", "sc.paste": "لصق", "sc.cut": "قص", "sc.select_all": "الكل", "sc.undo": "تراجع",
      "sc.redo": "إعادة", "sc.save": "حفظ", "sc.close": "إغلاق النافذة", "sc.switch": "تبديل النوافذ",
      "sc.desktop": "سطح المكتب", "sc.run": "تشغيل", "sc.taskmgr": "مدير المهام", "sc.newtab": "تبويب جديد",
      "sc.closetab": "إغلاق التبويب", "sc.refresh": "تحديث",
      "k.space": "مسافة", "k.win": "زر ويندوز",
      "screen.title": "الشاشة", "screen.live": "مباشر", "screen.sub": "مباشر، {w} في {h}", "screen.sub_paused": "متوقف مؤقتا",
      "screen.pause": "إيقاف", "screen.resume": "متابعة", "screen.keyboard": "لوحة المفاتيح", "screen.right_tap": "زر يمين",
      "screen.zoom": "تكبير", "screen.fit": "ملاءمة", "screen.full": "ملء الشاشة", "screen.full_exit": "تصغير الشاشة",
      "screen.hide": "إخفاء الأزرار", "screen.show": "إظهار الأزرار", "screen.q_fast": "أسرع", "screen.q_sharp": "أوضح",
      "screen.pad_hint": "حرك المؤشر بدقة من هنا، أو اضغط على الشاشة فوق مباشرة",
      "screen.loading": "يجيب صورة الشاشة…", "screen.paused": "متوقف مؤقتا، اضغط متابعة",
      "screen.error": "ما قدرت أجيب الشاشة، أحاول مرة ثانية…", "screen.type_ph": "اكتب ويوصل للحقل المختار…",
      "screen.right_on": "الضغطة الجاية بالزر اليمين",
      "ask.title": "المساعد", "ask.sub_ai": "يشتغل مع {p}", "ask.sub_basic": "الأوامر الأساسية، بدون ذكاء اصطناعي",
      "ask.intro_ai": "اكتب طلبك بكلامك: افتح ملف، شغّل برنامج، نفّذ أمر. أي شي ممكن يغيّر شي ينتظر موافقتك.",
      "ask.intro_basic": "بدون مزود ذكاء اصطناعي يفهم المساعد الأوامر الأساسية مثل الأمثلة تحت. أضف مزود من الإعدادات للطلبات الحرة.",
      "ask.mode_agent": "مساعد", "ask.mode_control": "نفّذ على الشاشة",
      "ask.placeholder": "اكتب طلبك", "ask.placeholder_ctl": "مثلا: افتح الإعدادات وشغّل الوضع الليلي",
      "ask.send": "إرسال", "ask.run": "تنفيذ", "ask.run_all": "نفّذ للنهاية", "ask.cancel": "إلغاء",
      "ask.answer": "أرسل", "ask.answer_ph": "جوابك…", "ask.danger": "خطوة حساسة",
      "ask.working": "يشتغل…", "ask.fix": "الحل:", "ask.open_settings": "افتح الإعدادات", "ask.more_help": "شرح",
      "ask.confirm": "اسألني قبل التنفيذ", "ask.clear": "مسح المحادثة", "ask.voice": "تكلم",
      "ask.voice_tip": "اضغط زر المايك في لوحة مفاتيح الجوال وتكلم",
      "ask.ex": ["افتح مجلد التنزيلات", "افتح كروم", "اخفض الصوت", "cmd: ipconfig", "اكتب مرحبا", "اقفل الجهاز"],
      "ctl.queued": "في الانتظار", "ctl.working": "يشتغل", "ctl.asking": "ينتظر جوابك", "ctl.paused": "متوقف مؤقتا",
      "ctl.frozen": "ينتظر دوره", "ctl.done": "خلص", "ctl.stopped": "توقف", "ctl.error": "خطأ", "ctl.failed": "ما نجح",
      "ctl.round": "جولة {n} من {max}", "ctl.pause": "إيقاف مؤقت", "ctl.resume": "متابعة", "ctl.stop": "إيقاف",
      "ctl.need_ai": "التنفيذ على الشاشة يحتاج مزود ذكاء اصطناعي يدعم الصور (من الإعدادات).",
      "power.lock": "قفل", "power.sleep": "سكون", "power.restart": "إعادة تشغيل", "power.restart_short": "إعادة", "power.shutdown": "إيقاف",
      "power.q_sleep": "تنويم الكمبيوتر؟", "power.t_sleep": "يصحى من زر الطاقة أو لوحة المفاتيح",
      "power.q_restart": "إعادة تشغيل الكمبيوتر؟", "power.q_shutdown": "إيقاف تشغيل الكمبيوتر؟",
      "power.t_off": "بيقفل كل البرامج المفتوحة، احفظ شغلك قبل",
      "power.now": "الحين", "power.10m": "بعد ١٠ دقائق", "power.1h": "بعد ساعة",
      "power.go_shutdown": "إيقاف التشغيل", "power.go_restart": "إعادة التشغيل", "power.go_sleep": "سكون",
      "power.cancel": "إلغاء الإيقاف", "power.cancelled": "انلغى الإيقاف",
      "power.off_at": "بينطفئ الكمبيوتر {when}", "power.restart_at": "بيعيد الكمبيوتر التشغيل {when}",
      "power.soon": "بعد ثواني", "power.in10": "بعد ١٠ دقائق", "power.in60": "بعد ساعة", "power.can_cancel": "تقدر تلغيه من هنا قبل ما يصير", "power.locked": "انقفل الكمبيوتر",
      "clip.get": "من حافظة الكمبيوتر", "clip.set": "إلى حافظة الكمبيوتر",
      "clip.get_title": "حافظة الكمبيوتر", "clip.empty": "الحافظة فاضية", "clip.copy_first": "انسخ التحديد أول (Ctrl+C)",
      "clip.set_title": "أرسل نص لحافظة الكمبيوتر", "clip.paste": "الصقه على طول بعد الإرسال", "clip.sent": "وصل النص للحافظة",
      "term.title": "الطرفية", "term.ph": "اكتب أمر…", "term.run": "تشغيل",
      "term.confirm": "هذا الأمر يحتاج موافقتك: {reason}", "term.run_anyway": "شغّله", "term.window": "شغّل في نافذة على الكمبيوتر",
      "term.no_output": "(بدون مخرجات)", "term.hello": "اكتب أمر وشغّله على الكمبيوتر. الأوامر الخطيرة تنتظر موافقتك.",
      "files.title": "الملفات", "files.desktop": "سطح المكتب", "files.downloads": "التنزيلات", "files.documents": "المستندات", "files.pictures": "الصور",
      "files.folder": "مجلد", "files.up": "للأعلى", "files.search": "بحث", "files.search_ph": "ابحث في هذا المجلد",
      "files.upload": "أرسل ملف للكمبيوتر", "files.selected": "محدد", "files.open": "افتح هناك", "files.save": "نزّله",
      "files.empty": "المجلد فاضي", "files.no_match": "ما فيه ملف بهذا الاسم", "files.more": "و{n} عنصر ثاني ما ينعرض",
      "files.sending": "يرسل {name}", "files.sent": "وصل الملف للكمبيوتر: {name}", "files.opened": "انفتح على الكمبيوتر: {name}",
      "game.title": "لعب", "game.sub": "يد تحكم للألعاب", "game.pad": "يد تحكم", "game.kbm": "ماوس وكيبورد", "game.ai": "المساعد يلعب",
      "game.map_hint": "تقدر تغير وش يسوي كل زر من زر الإعدادات فوق", "game.mouse": "الماوس",
      "game.map_title": "أزرار يد التحكم", "game.stick": "العصا اليسار", "game.dpad": "الأسهم", "game.arrows": "الأسهم",
      "game.reset": "رجّع الأصل", "game.button": "الزر {b}",
      "game.ai_goal": "وش تبي المساعد يسوي في اللعبة؟", "game.ai_goal_ph": "مثلا: امش يمين واقفز على العوائق",
      "game.ai_keys": "المفاتيح المسموحة", "game.k_arrows": "الأسهم ومسافة", "game.k_wasd": "WASD ومسافة", "game.k_all": "كل مفاتيح اللعب",
      "game.ai_time": "المدة", "game.t2": "دقيقتين", "game.t10": "١٠ دقائق", "game.tinf": "لين أوقفه",
      "game.ai_start": "خل المساعد يلعب", "game.ai_stop": "أوقف", "game.ai_step": "خطوة {n}", "game.ai_idle": "مو شغال",
      "game.ai_need": "هذا الوضع يحتاج مزود ذكاء اصطناعي يدعم الصور، تختاره من الإعدادات.",
      "game.lclick": "ضغط يسار", "game.rclick": "ضغط يمين", "game.look": "حرك الماوس من هنا، والنقرة ضغط",
      "webcam.title": "كاميرا الجوال", "webcam.sub": "كويب كام للكمبيوتر", "webcam.which": "أي كاميرا؟", "webcam.back": "الخلفية", "webcam.front": "الأمامية", "webcam.quality": "الجودة", "webcam.start": "شغّل الكاميرا", "webcam.stop": "أوقف الكاميرا", "webcam.off": "الكاميرا مطفية", "webcam.waiting": "ينتظر الصورة…", "webcam.sending": "يرسل {fps} صورة بالثانية · {size}", "webcam.hint": "في برنامج الاجتماع (Zoom أو Teams أو Meet) اختر الكاميرا «OBS Virtual Camera».", "webcam.keep": "حط الجوال على حامل بالعرض. الشاشة تبقى شغالة، ولو طلعت من هالصفحة تطفى الكاميرا.", "webcam.obs_missing": "ثبّت OBS Studio في الكمبيوتر (مجاني من obsproject.com)، هو اللي يعطي الكمبيوتر الكاميرا الافتراضية.", "webcam.obs_running": "OBS مفتوح من قبل، فما غيّرت فيه شي. أضف فيه «مصدر متصفح» بالعنوان http://127.0.0.1:{port}/webcam.html وشغّل «الكاميرا الافتراضية».", "webcam.obs_started": "فتحت OBS في الكمبيوتر وشغّلت الكاميرا الافتراضية.", "webcam.denied": "التطبيق يحتاج إذن الكاميرا. اسمح له وجرب مرة ثانية.", "webcam.failed": "ما اشتغلت الكاميرا: {e}", "webcam.obs": "كاميرا افتراضية عبر OBS", "webcam.obs_sub": "عشان تختارها كاميرا في Zoom أو Teams أو Meet (يحتاج OBS Studio)", "webcam.viewer": "تنعرض صورة الكاميرا في نافذة على الكمبيوتر، وتقدر تشارك هالنافذة في الاجتماع.", "webcam.viewer_open": "صورة الكاميرا معروضة في نافذة على الكمبيوتر.",
      "notify.title": "نبهني", "notify.sub": "أراقب الشاشة وأنبهك لما تخلص",
      "notify.running": "شغال الحين", "notify.watching": "يراقب: {label}",
      "notify.label": "وش تنتظر؟", "notify.label_ph": "مثلا: التنزيل", "notify.default_label": "الشاشة",
      "notify.when": "متى أنبهك؟", "notify.quiet": "لما توقف", "notify.change": "لما تتغير",
      "notify.quiet_help": "أنبهك لما تهدأ الشاشة أو المنطقة ويوقف التغيير، مثل نهاية تنزيل أو تصدير.",
      "notify.change_help": "أنبهك أول ما يتغير شي في المنطقة، مثل وصول رسالة.",
      "notify.region_hint": "اسحب على الصورة وحدد المنطقة اللي أراقبها",
      "notify.region": "المنطقة", "notify.whole": "راقب الشاشة كاملة",
      "notify.sound": "صوت", "notify.vibrate": "اهتزاز", "notify.shot": "صورة الشاشة مع التنبيه",
      "notify.start": "ابدأ المراقبة", "notify.stop": "إيقاف المراقبة",
      "notify.keep_open": "خل الريموت مفتوح على الجوال عشان يوصلك التنبيه.", "notify.stopped": "وقفت المراقبة",
      "devices.title": "الأجهزة", "devices.count": "{n} من {max} أجهزة",
      "devices.this": "هذا الجوال", "devices.others": "أجهزة ثانية",
      "devices.now": "متصل الحين", "devices.now_via": "متصل الحين عبر {net}", "devices.last": "آخر مرة {when}",
      "devices.signed_out": "خارج الجلسة", "devices.app": "تطبيق أندرويد", "devices.web": "متصفح",
      "devices.pin": "رمز PIN", "devices.has_pin": "محفوظ، ترجع فيه بدون رقم جديد", "devices.no_pin": "ما فيه رمز، اضغط وحطه",
      "devices.remove": "إزالة", "devices.remove_q": "إزالة «{name}»؟", "devices.remove_t": "بيحتاج رقم جديد عشان يرجع",
      "devices.rename": "اسم هذا الجوال", "devices.pin_new": "رمز جديد (٤ إلى ١٢ حرف أو رقم)", "devices.pin_old": "الرمز الحالي",
      "devices.pin_help": "الرمز يخليك ترجع بدون رقم الاقتران إذا طلعت من الجلسة.",
      "devices.max_note": "تقدر تربط لين {max} أجهزة على نفس الكمبيوتر",
      "devices.invite": "اقتران جهاز جديد", "devices.invite_ph": "اسم الجهاز الجديد",
      "devices.invite_code": "اكتب هذا الرقم والاسم «{name}» في الجهاز الجديد خلال ١٥ دقيقة",
      "devices.signout": "قطع الاتصال", "devices.unpair": "إزالة هذا الجوال من الكمبيوتر",
      "devices.unpair_q": "إزالة هذا الجوال؟", "devices.unpair_t": "بتحتاج رقم اقتران جديد عشان ترجع",
      "settings.title": "الإعدادات", "settings.lang": "اللغة", "settings.theme": "المظهر",
      "theme.auto": "تلقائي", "theme.light": "فاتح", "theme.dark": "داكن",
      "settings.mouse": "الماوس", "settings.speed": "سرعة المؤشر", "settings.natural": "تمرير طبيعي",
      "settings.assistant": "المساعد", "settings.provider": "مزود الذكاء الاصطناعي", "settings.key": "المفتاح",
      "settings.key_ok": "محفوظ في الكمبيوتر بس", "settings.key_none": "ما فيه مفتاح", "settings.no_ai": "بدون",
      "settings.confirm": "اسألني قبل التنفيذ", "settings.shell": "الطرفية",
      "settings.clear_memory": "مسح ذاكرة المساعد", "settings.memory_cleared": "انمسحت الذاكرة",
      "settings.connection": "الاتصال", "settings.remote": "من خارج البيت", "settings.remote_off": "مقفل",
      "settings.remote_on": "شغال لتطبيق أندرويد القديم", "settings.remote_sub": "لتطبيق أندرويد القديم (WifiRemote.apk) فقط، مقفل",
      "settings.help": "كيف يعمل", "settings.help_sub": "الاتصال ونقطة الاتصال والأمان",
      "settings.change_pc": "تغيير الكمبيوتر", "settings.change_pc_sub": "ارجع لصفحة البحث عن الكمبيوتر",
      "settings.version": "الإصدار {v}", "settings.saved": "انحفظ",
      "ai.title": "مزود الذكاء الاصطناعي", "ai.provider": "المزود", "ai.key": "مفتاح API",
      "ai.key_saved": "محفوظ ({hint}). اتركه فاضي عشان يبقى", "ai.key_ph": "الصق المفتاح هنا",
      "ai.model": "النموذج", "ai.list": "القائمة", "ai.base": "عنوان المزود (Base URL)",
      "ai.effort": "عمق التفكير", "effort.low": "سريع", "effort.medium": "متوسط", "effort.high": "عميق",
      "ai.fallback": "جرّب مزود ثاني إذا فشل", "ai.fallback_sub": "من المزودين اللي حفظت لهم مفتاح",
      "ai.save_test": "حفظ واختبار", "ai.testing": "يختبر…", "ai.key_local": "المفتاح ينحفظ في الكمبيوتر بس، وما يوصل للجوال.",
      "ai.no_models": "المزود ما رجّع قائمة نماذج",
      "help.title": "كيف يعمل",
      "common.close": "إغلاق", "common.save": "حفظ", "common.cancel": "إلغاء", "common.ok": "تمام", "common.copy": "نسخ",
      "common.copied": "انتسخ", "common.done": "تم", "common.back": "رجوع",
      "err.timeout": "الكمبيوتر تأخر في الرد", "err.network": "الجوال ما يوصل للكمبيوتر. تأكد إن البرنامج شغال وإنكم على نفس الشبكة",
      "err.session": "انتهت الجلسة على هذا الجوال، اربطه من جديد",
      "toast.opened": "انفتح: {x}",
      "ago.now": "الحين", "ago.min": "قبل {n} دقيقة", "ago.hour": "قبل {n} ساعة", "ago.yesterday": "أمس",
      "size": ["بايت", "كيلو", "ميجا", "جيجا"],
    },
    en: {
      "brand": "Remote",
      "boot.wait": "Connecting to the PC…",
      "pair.lead": "Connect this phone to your PC",
      "pair.step1": "Start the program on the PC",
      "pair.step2": "Scan the code or type the number",
      "pair.step2_sub": "The number is in the program's window",
      "pair.step2_app": "Type the number shown in the program's window",
      "pair.step2_app_sub": "Six digits. It changes after each use",
      "pair.scan": "Scan the QR code",
      "pair.scan_sub": "Open the phone camera and point it at the code",
      "pair.scan_sub_app": "Tap here and point the camera at the code",
      "pair.scan_title": "How do I scan the code?",
      "pair.scan_help": "Open your phone's Camera app (not this page) and point it at the QR code on the PC screen, then tap the link that appears. The remote opens already connected.\n\nOn iPhone the normal camera reads the code; on Android use the camera or Google Lens.",
      "pair.or": "or type the number",
      "pair.code_label": "Pairing number",
      "pair.found": "Found the PC: {pc}",
      "pair.net": "Same network",
      "pair.net_sub": "The phone and the PC on the same Wi-Fi or hotspot",
      "pair.connect": "Connect",
      "pair.linking": "Pairing…",
      "pair.bad_code": "Type all six digits",
      "pair.full": "This PC already has the most devices it allows. Pick one for this phone to replace:",
      "pair.have_pin": "I paired before and have a PIN",
      "pin.title": "Welcome back",
      "pin.lead": "The connection ended. Type your PIN to come back",
      "pin.pc_sub": "This phone is known to it, no new number needed",
      "pin.name": "Phone name",
      "pin.pin": "PIN",
      "pin.show": "Show the PIN",
      "pin.forgot": "Forgot the PIN? Pair again with the PC's number",
      "pin.go": "Connect",
      "pin.use_code": "Pair as a new device",
      "done.title": "Connected to {pc}",
      "done.lead": "This phone is called “{name}”. You won't need a code again on this phone.",
      "done.start": "Start",
      "install.label": "Add it to the Home Screen",
      "install.ios1": "In Safari, tap the Share button",
      "install.ios2": "Choose “Add to Home Screen”, then “Add”",
      "install.ios3": "Open the remote from the new icon. It stays paired",
      "install.android": "In Chrome, open the ⋮ menu and choose “Add to Home screen” or “Install app”.",
      "home.screen": "Screen", "home.pad": "Touchpad", "home.keys": "Typing", "home.terminal": "Terminal",
      "home.media": "Media", "home.media_sub": "Play or pause",
      "home.volume": "Volume", "home.muted": "Muted", "home.mouse": "Mouse",
      "home.files": "Files", "home.game": "Play", "home.notify": "Alert me", "home.devices": "Devices",
      "home.ask": "Assistant", "home.ask_sub": "Ask for anything, like: open Downloads",
      "home.webcam": "Phone camera", "home.webcam_sub": "Your PC's webcam for meetings",
      "home.slide_tip": "Slide up or down",
      "net.via": "Connected over {net}", "net.ok": "Connected", "net.off": "Connection lost, tap to retry",
      "media.previous": "Previous", "media.play_pause": "Play or pause", "media.next": "Next",
      "media.volume_down": "Volume down", "media.mute": "Mute", "media.volume_up": "Volume up",
      "pad.title": "Touchpad",
      "pad.hint": "One finger moves, a tap clicks. Two fingers scroll, a two-finger tap right-clicks",
      "pad.left": "Left", "pad.right": "Right", "pad.hold": "Hold", "pad.play": "Play",
      "pad.dragging": "Dragging", "pad.holding": "Button held",
      "keys.title": "Typing", "keys.open_keyboard": "Open the keyboard",
      "keys.placeholder": "Type here…",
      "keys.live": "Live", "keys.send_mode": "On send", "keys.send": "Send", "keys.clear": "Clear",
      "keys.hint_live": "Shows up on the PC as you type", "keys.hint_send": "Write the whole text, then tap Send",
      "keys.more": "More shortcuts", "keys.clipboard": "Clipboard",
      "sc.copy": "Copy", "sc.paste": "Paste", "sc.cut": "Cut", "sc.select_all": "All", "sc.undo": "Undo",
      "sc.redo": "Redo", "sc.save": "Save", "sc.close": "Close window", "sc.switch": "Switch window",
      "sc.desktop": "Desktop", "sc.run": "Run", "sc.taskmgr": "Task Manager", "sc.newtab": "New tab",
      "sc.closetab": "Close tab", "sc.refresh": "Refresh",
      "k.space": "Space", "k.win": "Windows key",
      "screen.title": "Screen", "screen.live": "Live", "screen.sub": "Live, {w} × {h}", "screen.sub_paused": "Paused",
      "screen.pause": "Pause", "screen.resume": "Resume", "screen.keyboard": "Keyboard", "screen.right_tap": "Right click",
      "screen.zoom": "Zoom", "screen.fit": "Fit", "screen.full": "Full screen", "screen.full_exit": "Exit full screen",
      "screen.hide": "Hide the buttons", "screen.show": "Show the buttons", "screen.q_fast": "Faster", "screen.q_sharp": "Sharper",
      "screen.pad_hint": "Move the pointer precisely here, or tap the screen above directly",
      "screen.loading": "Getting the screen…", "screen.paused": "Paused, tap Resume",
      "screen.error": "Couldn't get the screen, trying again…", "screen.type_ph": "Type into the selected field…",
      "screen.right_on": "The next tap will be a right-click",
      "ask.title": "Assistant", "ask.sub_ai": "Works with {p}", "ask.sub_basic": "Basic commands, no AI",
      "ask.intro_ai": "Say what you want in your own words: open a file, start a program, run a command. Anything that could change something waits for your OK.",
      "ask.intro_basic": "Without an AI provider the assistant understands basic commands like the ones below. Add a provider in Settings for free-form requests.",
      "ask.mode_agent": "Assistant", "ask.mode_control": "Do it on screen",
      "ask.placeholder": "Type your request", "ask.placeholder_ctl": "e.g. open Settings and turn on night light",
      "ask.send": "Send", "ask.run": "Run", "ask.run_all": "Run to the end", "ask.cancel": "Cancel",
      "ask.answer": "Send", "ask.answer_ph": "Your answer…", "ask.danger": "Careful step",
      "ask.working": "Working…", "ask.fix": "Fix:", "ask.open_settings": "Open Settings", "ask.more_help": "Explain",
      "ask.confirm": "Ask me before running", "ask.clear": "Clear the chat", "ask.voice": "Speak",
      "ask.voice_tip": "Tap the microphone on the phone's keyboard and speak",
      "ask.ex": ["open the Downloads folder", "open chrome", "volume down", "cmd: ipconfig", "type hello", "lock the PC"],
      "ctl.queued": "Queued", "ctl.working": "Working", "ctl.asking": "Waiting for you", "ctl.paused": "Paused",
      "ctl.frozen": "Waiting its turn", "ctl.done": "Finished", "ctl.stopped": "Stopped", "ctl.error": "Error", "ctl.failed": "Didn't work",
      "ctl.round": "Round {n} of {max}", "ctl.pause": "Pause", "ctl.resume": "Resume", "ctl.stop": "Stop",
      "ctl.need_ai": "Doing things on the screen needs an AI provider that reads images (Settings).",
      "power.lock": "Lock", "power.sleep": "Sleep", "power.restart": "Restart", "power.restart_short": "Restart", "power.shutdown": "Shut down",
      "power.q_sleep": "Put the PC to sleep?", "power.t_sleep": "It wakes with the power button or the keyboard",
      "power.q_restart": "Restart the PC?", "power.q_shutdown": "Shut the PC down?",
      "power.t_off": "Open programs will close, so save your work first",
      "power.now": "Now", "power.10m": "In 10 min", "power.1h": "In 1 hour",
      "power.go_shutdown": "Shut down", "power.go_restart": "Restart", "power.go_sleep": "Sleep",
      "power.cancel": "Cancel the shutdown", "power.cancelled": "Shutdown cancelled",
      "power.off_at": "The PC shuts down {when}", "power.restart_at": "The PC restarts {when}",
      "power.soon": "in a few seconds", "power.in10": "in 10 minutes", "power.in60": "in an hour", "power.can_cancel": "You can still cancel it here", "power.locked": "The PC is locked",
      "clip.get": "From the PC clipboard", "clip.set": "To the PC clipboard",
      "clip.get_title": "The PC clipboard", "clip.empty": "The clipboard is empty", "clip.copy_first": "Copy the selection first (Ctrl+C)",
      "clip.set_title": "Send text to the PC clipboard", "clip.paste": "Paste it right after sending", "clip.sent": "The text is on the PC clipboard",
      "term.title": "Terminal", "term.ph": "Type a command…", "term.run": "Run",
      "term.confirm": "This command needs your OK: {reason}", "term.run_anyway": "Run it", "term.window": "Run in a window on the PC",
      "term.no_output": "(no output)", "term.hello": "Type a command and run it on the PC. Risky commands wait for your OK.",
      "files.title": "Files", "files.desktop": "Desktop", "files.downloads": "Downloads", "files.documents": "Documents", "files.pictures": "Pictures",
      "files.folder": "Folder", "files.up": "Up", "files.search": "Search", "files.search_ph": "Search this folder",
      "files.upload": "Send a file to the PC", "files.selected": "Selected", "files.open": "Open there", "files.save": "Download",
      "files.empty": "This folder is empty", "files.no_match": "No file with that name", "files.more": "and {n} more not shown",
      "files.sending": "Sending {name}", "files.sent": "The file is on the PC: {name}", "files.opened": "Opened on the PC: {name}",
      "game.title": "Play", "game.sub": "A game pad for PC games", "game.pad": "Game pad", "game.kbm": "Mouse & keys", "game.ai": "Assistant plays",
      "game.map_hint": "Change what each button does with the settings button above", "game.mouse": "Mouse",
      "game.map_title": "Game pad buttons", "game.stick": "Left stick", "game.dpad": "Arrows", "game.arrows": "Arrows",
      "game.reset": "Back to default", "game.button": "Button {b}",
      "game.ai_goal": "What should the assistant do in the game?", "game.ai_goal_ph": "e.g. walk right and jump over obstacles",
      "game.ai_keys": "Allowed keys", "game.k_arrows": "Arrows and Space", "game.k_wasd": "WASD and Space", "game.k_all": "All game keys",
      "game.ai_time": "How long", "game.t2": "2 minutes", "game.t10": "10 minutes", "game.tinf": "Until I stop it",
      "game.ai_start": "Let the assistant play", "game.ai_stop": "Stop", "game.ai_step": "Step {n}", "game.ai_idle": "Not running",
      "game.ai_need": "This needs an AI provider that reads images, chosen in Settings.",
      "game.lclick": "Left click", "game.rclick": "Right click", "game.look": "Move the mouse here, a tap clicks",
      "webcam.title": "Phone camera", "webcam.sub": "A webcam for the PC", "webcam.which": "Which camera?", "webcam.back": "Back", "webcam.front": "Front", "webcam.quality": "Quality", "webcam.start": "Start the camera", "webcam.stop": "Stop the camera", "webcam.off": "The camera is off", "webcam.waiting": "Waiting for the picture…", "webcam.sending": "Sending {fps} frames a second · {size}", "webcam.hint": "In the meeting app (Zoom, Teams or Meet), pick the camera “OBS Virtual Camera”.", "webcam.keep": "Put the phone on a stand sideways. The screen stays on, and leaving this page turns the camera off.", "webcam.obs_missing": "Install OBS Studio on the PC (free, from obsproject.com). It gives the PC the virtual camera.", "webcam.obs_running": "OBS was already open, so I left it as it is. Add a Browser source with http://127.0.0.1:{port}/webcam.html and start the Virtual Camera.", "webcam.obs_started": "OBS is open on the PC with its virtual camera on.", "webcam.denied": "The app needs camera access. Allow it and try again.", "webcam.failed": "The camera didn't start: {e}", "webcam.obs": "Virtual camera through OBS", "webcam.obs_sub": "To pick it as the camera in Zoom, Teams and Meet (needs OBS Studio)", "webcam.viewer": "The camera shows in a window on the PC, and you can share that window in a meeting.", "webcam.viewer_open": "The camera picture is open in a window on the PC.",
      "notify.title": "Alert me", "notify.sub": "I watch the screen and tell you when it's done",
      "notify.running": "Watching now", "notify.watching": "Watching: {label}",
      "notify.label": "What are you waiting for?", "notify.label_ph": "e.g. the download", "notify.default_label": "the screen",
      "notify.when": "When should I tell you?", "notify.quiet": "When it stops", "notify.change": "When it changes",
      "notify.quiet_help": "I tell you when the screen or the area stops changing, like the end of a download or an export.",
      "notify.change_help": "I tell you as soon as something changes in the area, like a new message.",
      "notify.region_hint": "Drag on the picture to choose the area to watch",
      "notify.region": "Area", "notify.whole": "Watch the whole screen",
      "notify.sound": "Sound", "notify.vibrate": "Vibrate", "notify.shot": "Screen picture with the alert",
      "notify.start": "Start watching", "notify.stop": "Stop watching",
      "notify.keep_open": "Keep the remote open on the phone to get the alert.", "notify.stopped": "Stopped watching",
      "devices.title": "Devices", "devices.count": "{n} of {max} devices",
      "devices.this": "This phone", "devices.others": "Other devices",
      "devices.now": "Connected now", "devices.now_via": "Connected now over {net}", "devices.last": "Last seen {when}",
      "devices.signed_out": "Signed out", "devices.app": "Android app", "devices.web": "Browser",
      "devices.pin": "PIN", "devices.has_pin": "Saved, come back without a new number", "devices.no_pin": "No PIN yet, tap to set one",
      "devices.remove": "Remove", "devices.remove_q": "Remove “{name}”?", "devices.remove_t": "It will need a new number to come back",
      "devices.rename": "This phone's name", "devices.pin_new": "New PIN (4 to 12 letters or digits)", "devices.pin_old": "Current PIN",
      "devices.pin_help": "A PIN lets you come back without a pairing number if you sign out.",
      "devices.max_note": "Up to {max} devices can be paired with one PC",
      "devices.invite": "Pair a new device", "devices.invite_ph": "The new device's name",
      "devices.invite_code": "Type this number and the name “{name}” on the new device within 15 minutes",
      "devices.signout": "Disconnect", "devices.unpair": "Remove this phone from the PC",
      "devices.unpair_q": "Remove this phone?", "devices.unpair_t": "You'll need a new pairing number to come back",
      "settings.title": "Settings", "settings.lang": "Language", "settings.theme": "Look",
      "theme.auto": "Auto", "theme.light": "Light", "theme.dark": "Dark",
      "settings.mouse": "Mouse", "settings.speed": "Pointer speed", "settings.natural": "Natural scrolling",
      "settings.assistant": "Assistant", "settings.provider": "AI provider", "settings.key": "Key",
      "settings.key_ok": "Saved on the PC only", "settings.key_none": "No key", "settings.no_ai": "None",
      "settings.confirm": "Ask me before running", "settings.shell": "Terminal",
      "settings.clear_memory": "Clear the assistant's memory", "settings.memory_cleared": "Memory cleared",
      "settings.connection": "Connection", "settings.remote": "From outside home", "settings.remote_off": "Off",
      "settings.remote_on": "On for the older Android app", "settings.remote_sub": "Only for the older Android app (WifiRemote.apk), off",
      "settings.help": "How it works", "settings.help_sub": "Connecting, hotspots and safety",
      "settings.change_pc": "Change PC", "settings.change_pc_sub": "Back to the page that finds your PC",
      "settings.version": "Version {v}", "settings.saved": "Saved",
      "ai.title": "AI provider", "ai.provider": "Provider", "ai.key": "API key",
      "ai.key_saved": "Saved ({hint}). Leave empty to keep it", "ai.key_ph": "Paste the key here",
      "ai.model": "Model", "ai.list": "List", "ai.base": "Provider address (Base URL)",
      "ai.effort": "Thinking effort", "effort.low": "Quick", "effort.medium": "Medium", "effort.high": "Deep",
      "ai.fallback": "Try another provider when one fails", "ai.fallback_sub": "From the providers you saved a key for",
      "ai.save_test": "Save & test", "ai.testing": "Testing…", "ai.key_local": "The key is stored on the PC only and never sent to the phone.",
      "ai.no_models": "The provider sent no model list",
      "help.title": "How it works",
      "common.close": "Close", "common.save": "Save", "common.cancel": "Cancel", "common.ok": "OK", "common.copy": "Copy",
      "common.copied": "Copied", "common.done": "Done", "common.back": "Back",
      "err.timeout": "The PC took too long to answer", "err.network": "Can't reach the PC. Make sure the program is running and you're on the same network",
      "err.session": "This phone's session ended, pair it again",
      "toast.opened": "Opened: {x}",
      "ago.now": "just now", "ago.min": "{n} min ago", "ago.hour": "{n} h ago", "ago.yesterday": "yesterday",
      "size": ["B", "KB", "MB", "GB"],
    },
  };

  let lang = store.get("lang") || ((navigator.language || "").toLowerCase().startsWith("ar") ? "ar" : "en");
  function t(key, vars) {
    let s = T[lang][key];
    if (s === undefined) s = T.en[key];
    if (s === undefined) s = key;
    if (vars && typeof s === "string") s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined || vars[k] === null ? "" : vars[k]));
    return s;
  }
  /** Numbers in the reader's digits: ١٢٫٥ in Arabic, 12.5 in English. Codes and addresses stay as they are. */
  function num(x) {
    const s = String(x);
    return lang === "ar" ? s.replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]).replace(/\./g, "٫") : s;
  }
  const pct = (v) => (lang === "ar" ? num(Math.round(v)) + "٪" : Math.round(v) + "%");
  function size(n) {
    const u = t("size");
    let i = 0, v = n;
    while (v >= 1024 && i < 3) { v /= 1024; i += 1; }
    const shown = i === 0 || v >= 100 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, "");
    return num(shown) + " " + u[i];
  }
  function ago(ts) {
    if (!ts) return "";
    const s = Date.now() / 1000 - ts;
    if (s < 90) return t("ago.now");
    if (s < 3600) return t("ago.min", { n: num(Math.round(s / 60)) });
    if (s < 86400) return t("ago.hour", { n: num(Math.round(s / 3600)) });
    if (s < 172800) return t("ago.yesterday");
    return new Date(ts * 1000).toLocaleDateString(lang === "ar" ? "ar-SA" : "en-GB", { day: "numeric", month: "short" });
  }

  // ------------------------------------------------------------------ icons (drawn for this app, 24×24, 1.8 stroke)
  const ICONS = {
    pad: '<rect x="3.5" y="4" width="17" height="16" rx="3"/><path d="M3.5 15h17M12 15v5"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9"/>',
    screen: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.7 9.5a2.4 2.4 0 1 1 3.3 2.2c-.6.3-1 .8-1 1.4v.5M12 16.6h.01"/>',
    sliders: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>',
    prev: '<path d="M6.5 6v12M18 6.5 9.5 12l8.5 5.5z"/>',
    next: '<path d="M17.5 6v12M6 6.5l8.5 5.5L6 17.5z"/>',
    playpause: '<path d="M4.5 6.5 12 12l-7.5 5.5zM15.5 6.5v11M19.5 6.5v11"/>',
    play: '<path d="M7.5 5.5 18 12 7.5 18.5z"/>',
    pause: '<path d="M8.5 6v12M15.5 6v12"/>',
    voldown: '<path d="M4 9.5h3l4.5-3.5v12L7 14.5H4z"/><path d="M15 12h5"/>',
    volup: '<path d="M4 9.5h3l4.5-3.5v12L7 14.5H4z"/><path d="M15 12h5M17.5 9.5v5"/>',
    vol: '<path d="M4 9.5h3l4.5-3.5v12L7 14.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    mute: '<path d="M4 9.5h3l4.5-3.5v12L7 14.5H4z"/><path d="m15.5 9.5 5 5M20.5 9.5l-5 5"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>',
    restart: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
    power: '<path d="M12 3.5v8"/><path d="M7.2 6.6a7.5 7.5 0 1 0 9.6 0"/>',
    terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7 9.5 3 2.5-3 2.5M12.5 15h4.5"/>',
    chev: '<path d="m9.5 6 6 6-6 6"/>',
    folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    up: '<path d="M12 19V6M6.5 11.5 12 6l5.5 5.5"/>',
    down: '<path d="M12 5v13M6.5 12.5 12 18l5.5-5.5"/>',
    left: '<path d="M19 12H6M11.5 6.5 6 12l5.5 5.5"/>',
    right: '<path d="M5 12h13M12.5 6.5 18 12l-5.5 5.5"/>',
    back: '<path d="M19 12H6M11.5 6.5 6 12l5.5 5.5"/>',
    enter: '<path d="M19 5.5v6a2 2 0 0 1-2 2H6M10 9.5l-4 4 4 4"/>',
    backspace: '<path d="M8.5 5.5H19a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H8.5L3.5 12z"/><path d="m11 9.5 5 5M16 9.5l-5 5"/>',
    tab: '<path d="M4 12h12M12 8l4 4-4 4M20 6v12"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
    paste: '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3.5h6V5M9 11h6M9 15h4"/>',
    undo: '<path d="M9 14 4.5 9.5 9 5"/><path d="M4.5 9.5h9.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="M15 14l4.5-4.5L15 5"/><path d="M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3"/>',
    cut: '<circle cx="6.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/><path d="M8.5 16 18 4.5M15.5 16 6 4.5"/>',
    selectall: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
    wifi: '<path d="M3.5 9.5a12 12 0 0 1 17 0M6.5 12.5a7.5 7.5 0 0 1 11 0M9.5 15.5a3.2 3.2 0 0 1 5 0"/><path d="M12 19h.01"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    close: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
    mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
    game: '<path d="M7.5 8h9a4.5 4.5 0 0 1 4.4 5.4l-.8 3.8a2 2 0 0 1-3.5.8L14.5 16h-5l-2.1 2a2 2 0 0 1-3.5-.8l-.8-3.8A4.5 4.5 0 0 1 7.5 8z"/><path d="M8 11v3M6.5 12.5h3M15.5 11.5h.01M17.5 13.5h.01"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    mouse: '<rect x="6.5" y="3.5" width="11" height="17" rx="5.5"/><path d="M12 7v3"/>',
    spark: '<path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    devices: '<rect x="2.5" y="5" width="13" height="10" rx="1.5"/><path d="M6.5 19h5M9 15v4"/><rect x="17" y="8" width="4.5" height="11" rx="1.2"/>',
    send: '<path d="M5 12h13M13 6.5 18.5 12 13 17.5"/>',
    scroll: '<path d="M12 4v16M8.5 7.5 12 4l3.5 3.5M8.5 16.5 12 20l3.5-3.5"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    camera: '<path d="M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5L16 6.5h2a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="m4.5 4.5 15 15"/>',
    download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
    upload: '<path d="M12 15.5v-11M7.5 9 12 4.5 16.5 9M5 19.5h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
    file: '<path d="M7 3.5h7l4 4v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M14 3.5v4h4"/>',
    doc: '<path d="M7 3.5h7l4 4v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M14 3.5v4h4M9 12.5h6M9 16h6"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 16-5-5-9.5 9"/>',
    video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
    music: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    archive: '<rect x="3.5" y="4" width="17" height="5" rx="1.5"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4"/>',
    app: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 9h16M7 6.5h.01M9.5 6.5h.01"/>',
    code: '<path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 6l-3 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
    pencil: '<path d="M4.5 19.5l1-4L15.5 5.5a2.1 2.1 0 0 1 3 3L8.5 18.5z"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16 7l2.5 2.5"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.5h.01"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
    vibrate: '<rect x="8" y="4.5" width="8" height="15" rx="2"/><path d="M4.5 9v6M19.5 9v6"/>',
    fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
    shrink: '<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M15 4v3.5A1.5 1.5 0 0 0 16.5 9H20M9 20v-3.5A1.5 1.5 0 0 0 7.5 15H4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20"/>',
    zoom: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4M11 8.5v5M8.5 11h5"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    tablet: '<rect x="4.5" y="3" width="15" height="18" rx="2.5"/><path d="M11 18h2"/>',
    crop: '<path d="M6.5 3v13.5a1 1 0 0 0 1 1H21M3 6.5h13.5a1 1 0 0 1 1 1V21"/>',
    logout: '<path d="M9.5 20H6a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 6 4h3.5M15 16.5 19.5 12 15 7.5M19.5 12H9"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    share: '<path d="M12 3.5v11M8 7.5l4-4 4 4M7 11H6a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-6A1.5 1.5 0 0 0 18 11h-1"/>',
  };
  function icon(name, cls = "") {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", ("ic " + cls).trim());
    svg.innerHTML = ICONS[name] || "";
    return svg;
  }
  function paintIcons(root = document) {
    for (const el of $$("[data-icon]", root)) {
      if (!el.querySelector("svg")) el.prepend(icon(el.dataset.icon));
    }
  }
  function setIcon(el, name) { el.replaceChildren(icon(name)); }

  // ------------------------------------------------------------------ talking to the PC
  const api = {
    token: store.get("token"),
    onLost: null,
    async req(method, path, body, opts = {}) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), opts.timeout || 9000);
      const headers = { "X-Lang": lang };
      if (this.token) headers["X-Auth-Token"] = this.token;
      const init = { method, headers, signal: ctl.signal, cache: "no-store" };
      if (body !== undefined) { headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
      try {
        const r = await fetch(path, init);
        if (opts.raw) return r;
        let data = {};
        try { data = await r.json(); } catch { data = {}; }
        if (typeof data !== "object" || data === null) data = {};
        data.status = r.status;
        if (r.status === 401 && data.error === "not paired" && this.token && this.onLost) this.onLost();
        net.up();
        return data;
      } catch (e) {
        if (!opts.quiet) net.down();
        return { ok: false, network: true, error: e && e.name === "AbortError" ? t("err.timeout") : t("err.network") };
      } finally {
        clearTimeout(timer);
      }
    },
    get(path, opts) { return this.req("GET", path, undefined, opts); },
    post(path, body, opts) { return this.req("POST", path, body || {}, opts); },
    cmd(action, payload, opts) { return this.post("/cmd", { action, payload: payload || {} }, opts); },
  };

  // connection state shown under the PC name
  const net = {
    bad: 0,
    up() { if (this.bad) { this.bad = 0; main.header(); } },
    down() { this.bad += 1; if (this.bad >= 2) main.header(); },
  };

  // ------------------------------------------------------------------ toasts and the sheet from the bottom
  function toast(title, body = "", bad = false) {
    const el = h("div", { class: "toast" + (bad ? " bad" : "") }, h("b", { text: title }), body ? h("span", { text: body }) : null);
    $("#toasts").append(el);
    setTimeout(() => el.remove(), bad ? 6000 : 3500);
  }
  function fail(res) { if (res && !res.ok) toast(res.error || t("err.network"), "", true); return res; }

  const dialog = {
    onClose: null,
    /** A sheet: optional big round icon, a title, a line of text, anything else, then full-width buttons. */
    open({ icon: ic, tone = "red", title, text, body, buttons = [], onClose }) {
      const kids = [];
      if (ic) kids.push(h("span", { class: "big " + tone }, icon(ic)));
      if (title) kids.push(h("h3", { id: "dlgTitle", text: title }));
      if (text) kids.push(h("p", { class: "dtext", text }));
      if (body) kids.push(...[body].flat().filter(Boolean));
      for (const b of buttons) {
        kids.push(h("button", { class: "btn wide " + (b.cls || "gray"), type: "button", onclick: b.onclick },
          b.icon ? icon(b.icon) : null, b.label));
      }
      const host = $("#dlgBody");
      host.replaceChildren(...kids);
      paintIcons(host);
      this.onClose = onClose || null;
      $("#dialog").hidden = false;
      host.scrollTop = 0;
      return host;
    },
    close() {
      if ($("#dialog").hidden) return;
      $("#dialog").hidden = true;
      $("#dlgBody").replaceChildren();
      const fn = this.onClose;
      this.onClose = null;
      if (fn) fn();
    },
  };
  function confirmBox({ title, text, yes, danger = false, icon: ic, tone }) {
    return new Promise((done) => {
      let answered = false;
      const finish = (v) => { if (!answered) { answered = true; done(v); dialog.close(); } };
      dialog.open({
        icon: ic, tone, title, text,
        buttons: [{ label: yes, cls: danger ? "red" : "blue", onclick: () => finish(true) },
          { label: t("common.cancel"), cls: "gray", onclick: () => finish(false) }],
        onClose: () => { if (!answered) { answered = true; done(false); } },
      });
    });
  }

  // small builders for lists, switches and choices
  function segOf(values, current, onpick) {
    const seg = h("div", { class: "seg" }, values.map(([v, label]) => h("button", {
      type: "button", "data-v": v, text: label, "aria-pressed": String(v === current),
      onclick: () => { segSet(seg, v); onpick(v); },
    })));
    return seg;
  }
  function segSet(seg, v) { for (const b of $$("button", seg)) b.setAttribute("aria-pressed", String(b.dataset.v === v)); }
  function sw(checked, onchange, label) {
    const el = h("input", { class: "sw", type: "checkbox", "aria-label": label || null });
    el.checked = !!checked;
    el.addEventListener("change", () => onchange(el.checked));
    return el;
  }
  function li({ icon: ic, tone = "", title, sub, end, onclick, cls = "" }) {
    return h(onclick ? "button" : "div", { class: ("li " + cls + (ic ? "" : " no-ico")).trim(), type: onclick ? "button" : null, onclick },
      ic ? h("span", { class: "ico " + tone }, icon(ic)) : null,
      h("span", { class: "tx" }, h("b", { text: title }), sub ? h("small", { text: sub }) : null),
      end ? h("span", { class: "end" }, end) : null);
  }
  const chev = () => h("span", { class: "chev" }, icon("chev"));
  const lst = (...rows) => h("div", { class: "lst" }, rows.flat().filter(Boolean));
  const seclbl = (text) => h("div", { class: "seclbl", text });
  function rb(ic, label, onclick, cls = "") { return h("button", { class: ("rb " + cls).trim(), type: "button", "aria-label": label, title: label, onclick }, icon(ic)); }
  function rangeFill(el) {
    const p = (Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min)) * 100;
    el.style.setProperty("--p", clamp(p, 0, 100) + "%");
  }

  // ------------------------------------------------------------------ screens (pairing, PIN, done, the remote)
  function show(id) {
    for (const s of $$(".screen")) s.hidden = s.id !== id;
    if (id !== "screen-main") { screenView.stop(); game.releaseAll(); if (nav.page === "tool") tool.leave(); }
  }

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    for (const el of $$("[data-t]")) el.textContent = t(el.dataset.t);
    for (const el of $$("[data-t-ph]")) el.placeholder = t(el.dataset.tPh);
    for (const el of $$("[data-t-aria]")) { el.setAttribute("aria-label", t(el.dataset.tAria)); el.title = t(el.dataset.tAria); }
    for (const b of $$("[data-lang-toggle]")) b.textContent = lang === "ar" ? "English" : "عربي";
    keyboard.hint();
    ask.intro();
    main.header();
    home.draw();
    screenView.marks();
    screenView.pauseMark();
    if (nav.page === "tool" && !$("#screen-main").hidden) tool.render(tool.name, tool.arg);
  }
  function setLang(v) { lang = v; store.set("lang", v); applyLang(); }

  // dark is the default; Auto follows the phone
  const lightQuery = window.matchMedia("(prefers-color-scheme: light)");
  function applyTheme() {
    const v = store.get("theme", "dark");
    document.documentElement.setAttribute("data-theme", v);
    const light = v === "light" || (v === "auto" && lightQuery.matches);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#f2f2f7" : "#000000");
  }
  if (lightQuery.addEventListener) lightQuery.addEventListener("change", () => { if (store.get("theme", "dark") === "auto") applyTheme(); });

  // iPhone keyboards cover the page instead of shrinking it: keep the remote inside what is visible
  function fitViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement.style;
    const apply = () => {
      root.setProperty("--vvh", vv.height + "px");
      root.setProperty("--vvt", vv.offsetTop + "px");
    };
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    apply();
  }

  // ------------------------------------------------------------------ pairing
  const pc = { name: store.get("pc_name", ""), version: "", w: 1920, h: 1080, network: null, ai: false, aiLabel: "",
    confirmMode: "smart", devices: null };

  const DIGITS = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
    "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };
  const asciiDigits = (s) => s.replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d]).replace(/\D/g, "");

  const pairing = {
    error(msg) { const el = $("#pairError"); el.textContent = msg || ""; el.hidden = !msg; },
    otp() {
      const input = $("#codeInput");
      const v = input.value;
      const focused = document.activeElement === input;
      $$(".otp span").forEach((s, i) => {
        s.textContent = v[i] || "";
        s.classList.toggle("cur", focused && i === Math.min(v.length, 5));
      });
    },
    async findPc() {
      const st = await api.get("/status", { quiet: true, timeout: 5000 });
      if (st.ok && st.name) {
        pc.name = st.name;
        $("#pcFoundText").textContent = t("pair.found", { pc: st.name });
        $("#pcFound").hidden = false;
        main.header();
      }
    },
    async withCode(code, replace = "") {
      this.error("");
      const btn = $("#codeSubmit");
      btn.disabled = true;
      btn.textContent = t("pair.linking");
      const res = await api.post("/web/pair", { code, name: store.get("name") || defaultName(), device_key: deviceKey(), replace });
      btn.disabled = false;
      btn.textContent = t("pair.connect");
      if (res.ok) return this.done(res);
      if (res.status === 409 && Array.isArray(res.devices)) return this.chooseReplace(code, res.devices);
      this.error(res.error || t("err.network"));
      return false;
    },
    chooseReplace(code, list) {
      $("#replaceBox").hidden = false;
      $("#replaceList").replaceChildren(...list.map((d) => li({
        icon: d.kind === "web" ? "screen" : "phone", tone: "gray", title: d.name,
        sub: d.kind === "web" ? t("devices.web") : t("devices.app"), end: chev(), onclick: () => this.withCode(code, d.id),
      })));
    },
    done(res) {
      api.token = res.token;
      store.set("token", res.token);
      store.set("device_id", res.device_id);
      store.set("name", res.name);
      store.set("pc_name", res.pc_name || "");
      pc.name = res.pc_name || pc.name;
      $("#replaceBox").hidden = true;
      forgetHandoff();
      history.replaceState(null, "", "/");  // the used /p/<secret> must not be what the Home Screen icon saves
      $("#doneTitle").textContent = t("done.title", { pc: pc.name });
      $("#doneLead").textContent = t("done.lead", { name: res.name });
      $("#installIos").hidden = !(IS_IOS && !STANDALONE);
      $("#installAndroid").hidden = !(IS_ANDROID && !STANDALONE);
      show("screen-done");
      prepareInstall();
      return true;
    },
  };

  /** iPhone Home Screen apps get their own storage: put a one-use handoff in the address they will save. */
  async function prepareInstall() {
    if (!api.token || STANDALONE) return;
    let link = document.querySelector('link[rel="manifest"]');
    if (!link) { link = h("link", { rel: "manifest", href: "/manifest.webmanifest" }); document.head.append(link); }
    if (!IS_IOS) return;
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem("wr.handoff") || "null"); } catch { saved = null; }
    if (!saved || !saved.code || Date.now() - saved.t > 20 * 60 * 1000) {  // the PC keeps it 2 hours: renew well before
      const res = await api.post("/web/handoff", {}, { quiet: true });
      if (!res.ok || !res.code || !api.token) return;
      saved = { code: res.code, t: Date.now() };
      try { sessionStorage.setItem("wr.handoff", JSON.stringify(saved)); } catch { /* ignore */ }
    }
    link.href = "/manifest.webmanifest?h=" + encodeURIComponent(saved.code);
    if (location.pathname === "/") history.replaceState(history.state, "", "/?h=" + saved.code);
  }
  /** The session on this device ended: no Home Screen link may carry it any more. */
  function forgetHandoff() {
    try { sessionStorage.removeItem("wr.handoff"); } catch { /* ignore */ }
    if (location.search.includes("h=")) history.replaceState(history.state, "", "/");
    const link = document.querySelector('link[rel="manifest"]');
    if (link) link.href = "/manifest.webmanifest";
  }

  // ------------------------------------------------------------------ pages: home, pad, keys, screen, ask, tool
  const nav = {
    page: "home",
    hooks: {},
    show(state) {
      const p = (state && state.p) || "home";
      if (!$("#page-" + p)) { this.show({ p: "home" }); return; }
      const prev = this.page;
      if (prev !== p || p === "tool") { const hk = this.hooks[prev]; if (hk && hk.leave) hk.leave(); }
      this.page = p;
      for (const s of $$(".page")) s.hidden = s.dataset.page !== p;
      dialog.close();
      if (p === "tool") tool.render(state.tool, state.arg);
      const hk = this.hooks[p];
      if (hk && hk.enter) hk.enter(state);
      if (p !== "tool") $("#page-" + p).scrollTop = 0;
    },
    go(p, extra = {}) {
      const st = { p, ...extra };
      history.pushState(st, "", location.pathname + location.search);
      this.show(st);
    },
    back() {
      if (history.state && history.state.p && history.state.p !== "home") history.back();
      else this.show({ p: "home" });
    },
  };
  window.addEventListener("popstate", (e) => {
    if ($("#screen-main").hidden) return;
    nav.show(e.state || { p: "home" });
  });

  const tool = {
    name: "", arg: null, cleanup: null, gen: 0,
    open(name, arg) { nav.go("tool", { tool: name, arg: arg === undefined ? null : arg }); },
    render(name, arg) {
      this.leave();
      this.name = name;
      this.arg = arg;
      const page = $("#page-tool");
      page.className = "page page-tool tool-" + name;
      $("#toolTitle").textContent = "";
      $("#toolSub").textContent = "";
      $("#toolActs").replaceChildren();
      $("#toolBody").replaceChildren();
      $("#toolBody").scrollTop = 0;
      const fn = TOOLS[name];
      if (fn) fn(arg);
    },
    head(title, sub = "", acts = []) {
      $("#toolTitle").textContent = title;
      $("#toolSub").textContent = sub;
      $("#toolActs").replaceChildren(...acts.filter(Boolean));
    },
    sub(text) { $("#toolSub").textContent = text || ""; },
    body(...nodes) {
      const b = $("#toolBody");
      b.append(...nodes.flat(2).filter(Boolean));
      paintIcons(b);
      return b;
    },
    leave() {
      this.gen += 1;
      const c = this.cleanup;
      this.cleanup = null;
      if (c) { try { c(); } catch { /* ignore */ } }
    },
  };
  nav.hooks.tool = { leave: () => tool.leave() };

  const main = {
    timer: 0,
    async enter() {
      show("screen-main");
      history.replaceState({ p: "home" }, "", location.pathname + location.search);
      nav.show({ p: "home" });
      this.header();
      home.draw();
      await this.refresh(true);
      api.get("/config", { quiet: true }).then((c) => { if (c.ok) applyConfig(c); });
      clearInterval(this.timer);
      this.timer = setInterval(() => { if (!document.hidden && !$("#screen-main").hidden) this.refresh(); }, 15000);
      prepareInstall();
    },
    async refresh(first = false) {
      const [st, dv, ws, gs] = await Promise.all([api.get("/status", { quiet: true }), api.get("/devices", { quiet: true }),
        api.get("/watch/status", { quiet: true }), api.get("/game/status", { quiet: true })]);
      if (st.network && dv.network) { net.bad = Math.max(net.bad, 1); net.down(); } else if (first) net.up();
      if (st.ok) {
        pc.name = st.name; pc.version = st.version;
        pc.w = (st.screen && st.screen.w) || pc.w; pc.h = (st.screen && st.screen.h) || pc.h;
        store.set("pc_name", pc.name);
      }
      if (dv.ok) { pc.network = dv.network || null; pc.devices = dv; }
      if (ws.ok) home.lit("#tileNotify", !!ws.running);
      if (gs.ok) home.lit("#tileGame", !!gs.running);
      this.header();
      vol.refresh();
    },
    header() {
      for (const el of $$(".pc-name-slot")) el.textContent = pc.name || "…";
      const off = net.bad >= 2;
      $("#pcState").classList.toggle("off", off);
      $("#netDot").className = "dot " + (off ? "off" : "live");
      const label = pc.network && pc.network.label;
      $("#pcNet").textContent = off ? t("net.off") : (label ? t("net.via", { net: label }) : t("net.ok"));
      screenView.sub();
    },
  };

  function applyConfig(c) {
    pc.ai = !!c.ai_ready;
    const eff = c.ai_effective || {};
    const preset = (c.providers || []).find((p) => p.id === eff.provider);
    pc.aiLabel = preset ? preset.label : (eff.provider || "");
    pc.confirmMode = (c.settings && c.settings.confirm_mode) || "smart";
    $("#askConfirm").checked = pc.confirmMode === "always";
    ask.intro();
  }

  // ------------------------------------------------------------------ input to the PC, in order
  const settings = {
    speed: () => clamp(Number(store.get("speed", 1.6)), 0.6, 3.5),
    natural: () => store.get("natural", true) !== false,
  };

  /** All input reaches the PC in the order it happened (a button "up" never overtakes its "down", typed text
      keeps its order). Pointer moves and scrolls that pile up while a request is on its way merge into one. */
  const input = {
    chain: Promise.resolve(),
    send(action, payload, timeout = 6000) {
      this.chain = this.chain.then(() => api.cmd(action, payload, { timeout, quiet: true }));
      return this.chain;
    },
    /** Queue ``make()`` once; it runs when its turn comes and reads the latest values then. */
    merged(holder, make) {
      if (holder.queued) return;
      holder.queued = true;
      this.chain = this.chain.then(() => { holder.queued = false; return make(); });
    },
  };
  const mover = {
    dx: 0, dy: 0, queued: false,
    add(dx, dy) {
      this.dx += dx; this.dy += dy;
      input.merged(this, () => {
        const x = Math.trunc(this.dx), y = Math.trunc(this.dy);
        this.dx -= x; this.dy -= y;
        return x || y ? api.cmd("mouse.move_rel", { dx: x, dy: y }, { timeout: 4000, quiet: true }) : null;
      });
    },
  };
  const scroller = {
    v: 0, hz: 0, queued: false,
    add(dy, dx) {
      this.v += dy; this.hz += dx;
      input.merged(this, () => {
        const v = Math.trunc(this.v), hz = Math.trunc(this.hz);
        this.v -= v; this.hz -= hz;
        if (Math.abs(v) >= Math.abs(hz) && v) return api.cmd("mouse.scroll", { delta: v }, { timeout: 4000, quiet: true });
        return hz ? api.cmd("mouse.scroll", { delta: hz, horizontal: true }, { timeout: 4000, quiet: true }) : null;
      });
    },
  };
  const pointerTo = {  // absolute moves while dragging on the live screen
    pos: null, queued: false,
    set(p) { this.pos = p; input.merged(this, () => api.cmd("mouse.move", this.pos, { timeout: 4000, quiet: true })); },
  };
  function buzz(ms = 8) { if (navigator.vibrate) try { navigator.vibrate(ms); } catch { /* ignore */ } }

  // the Hold button: the left mouse button stays down until pressed again (drag with one finger, then let go)
  const hold = {
    on: false,
    toggle() { if (this.on) this.release(); else { this.on = true; input.send("mouse.down", { button: "left" }); this.mark(); buzz(12); } },
    release() { if (!this.on) return; this.on = false; input.send("mouse.up", { button: "left" }); this.mark(); },
    mark() { $("#btnHold").classList.toggle("on", this.on); padMain.state(this.on ? t("pad.holding") : ""); },
  };

  /** A touchpad: one finger moves and taps, two fingers scroll and right-click, hold still then move to drag. */
  function makePad(el) {
    const finger = $(".finger", el), stateEl = $(".pad-state", el), strip = $(".strip", el);
    const p = { pts: new Map(), mode: "", moved: false, t0: 0, last: 0, timer: 0, dragging: false, maxPts: 0, stripY: null };
    const state = (text) => {
      if (stateEl) { stateEl.textContent = text || ""; stateEl.hidden = !text; }
      el.classList.toggle("is-dragging", !!text);
    };
    const showFinger = (e) => {
      if (!finger) return;
      const r = el.getBoundingClientRect();
      finger.style.left = (e.clientX - r.left) + "px";
      finger.style.top = (e.clientY - r.top) + "px";
      finger.hidden = false;
    };
    el.addEventListener("pointerdown", (e) => {
      if (strip && strip.contains(e.target)) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      p.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
      p.maxPts = Math.max(p.maxPts, p.pts.size);
      if (p.pts.size === 1) {
        p.mode = "one"; p.moved = false; p.t0 = performance.now(); p.last = p.t0; p.maxPts = 1;
        showFinger(e);
        clearTimeout(p.timer);
        p.timer = setTimeout(() => {  // hold still, then move: drag
          if (!p.moved && p.pts.size === 1 && !hold.on) {
            p.dragging = true; input.send("mouse.down", { button: "left" }); state(t("pad.dragging")); buzz(15);
          }
        }, 420);
      } else {
        p.mode = "two"; clearTimeout(p.timer);
        if (finger) finger.hidden = true;
      }
    });
    el.addEventListener("pointermove", (e) => {
      const pt = p.pts.get(e.pointerId);
      if (!pt) return;
      const dx = e.clientX - pt.x, dy = e.clientY - pt.y;
      pt.x = e.clientX; pt.y = e.clientY;
      if (Math.hypot(pt.x - pt.x0, pt.y - pt.y0) > 7) { if (!p.moved) clearTimeout(p.timer); p.moved = true; }
      if (p.mode === "one" && p.pts.size === 1) {
        showFinger(e);
        const now = performance.now();
        const dt = Math.max(1, now - p.last); p.last = now;
        const speed = Math.hypot(dx, dy) / dt;  // px per ms
        const gain = settings.speed() * (1 + 1.1 * Math.min(speed, 2.5));
        mover.add(dx * gain, dy * gain);
      } else if (p.pts.size >= 2) {
        const share = 1 / p.pts.size;  // the fingers move together: their average is the scroll
        const dir = settings.natural() ? 1 : -1;
        scroller.add(dir * dy * share * 5, -dir * dx * share * 5);
      }
    });
    const up = (e, cancelled) => {
      if (!p.pts.has(e.pointerId)) return;
      p.pts.delete(e.pointerId);
      if (p.pts.size > 0) return;
      clearTimeout(p.timer);
      if (finger) finger.hidden = true;
      const quick = performance.now() - p.t0 < 260;
      if (p.dragging) {
        p.dragging = false; input.send("mouse.up", { button: "left" });
        state(hold.on && el === $("#pad") ? t("pad.holding") : "");
      } else if (!cancelled && !p.moved && quick) {
        input.send("mouse.click", { button: p.maxPts >= 2 ? "right" : "left" });
      }
      p.mode = ""; p.maxPts = 0;
    };
    el.addEventListener("pointerup", (e) => up(e, false));
    el.addEventListener("pointercancel", (e) => up(e, true));
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    if (strip) {  // the strip at the edge scrolls with one finger
      strip.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); strip.setPointerCapture(e.pointerId); p.stripY = e.clientY; });
      strip.addEventListener("pointermove", (e) => {
        if (p.stripY === null) return;
        e.stopPropagation();
        const dy = e.clientY - p.stripY; p.stripY = e.clientY;
        scroller.add((settings.natural() ? 1 : -1) * dy * 4, 0);
      });
      const stripEnd = (e) => { e.stopPropagation(); p.stripY = null; };
      strip.addEventListener("pointerup", stripEnd);
      strip.addEventListener("pointercancel", stripEnd);
    }
    return { state };
  }
  let padMain = { state() {} };

  // repeatable keys (volume, arrows): keep pressing while held
  function bindKey(el, fn) {
    let timer = 0, rep = 0;
    const stop = () => { clearTimeout(timer); clearInterval(rep); el.classList.remove("is-down"); };
    if (el.hasAttribute("data-repeat")) {
      el.addEventListener("pointerdown", () => { el.classList.add("is-down"); fn(); timer = setTimeout(() => { rep = setInterval(fn, 140); }, 420); });
      el.addEventListener("pointerup", stop); el.addEventListener("pointerleave", stop); el.addEventListener("pointercancel", stop);
      el.addEventListener("click", (e) => { if (e.detail === 0) fn(); });  // keyboard / screen reader
    } else {
      el.addEventListener("click", fn);
    }
  }

  // ------------------------------------------------------------------ home: the tiles
  const home = {
    lit(sel, on) { const el = $(sel); if (el) el.classList.toggle("on", on); },
    draw() { vol.draw(); speedTile.draw(); },
  };

  /** A tall tile you slide up and down, like the brightness and volume tiles of a phone. */
  function slideTile(el, { get, set, tap, end }) {
    let start = null;
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      start = { y: e.clientY, v: get(), moved: false };
      el.classList.add("dragging");
    });
    el.addEventListener("pointermove", (e) => {
      if (!start) return;
      const dy = start.y - e.clientY;
      if (Math.abs(dy) > 5) start.moved = true;
      if (start.moved) set(start.v + dy / el.clientHeight * 100);
    });
    const done = () => {
      if (!start) return;
      const moved = start.moved;
      start = null;
      el.classList.remove("dragging");
      if (!moved && tap) tap(); else if (end) end();
    };
    el.addEventListener("pointerup", done);
    el.addEventListener("pointercancel", () => { start = null; el.classList.remove("dragging"); });
    el.addEventListener("keydown", (e) => {
      const step = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5 }[e.key];
      if (step) { e.preventDefault(); set(get() + step); if (end) end(); }
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (tap) tap(); }
    });
  }

  // the volume tile shows and sets the PC's real level; if Windows won't say, it sends volume keys instead
  const vol = {
    level: null, muted: false, real: true, virtual: 50, queued: false,
    init() {
      slideTile($("#volTile"), {
        get: () => (this.real ? (this.level === null ? 50 : this.level) : this.virtual),
        set: (v) => this.set(v),
        tap: () => this.toggleMute(),
      });
    },
    async refresh() {
      const r = await api.cmd("media.volume_get", {}, { quiet: true, timeout: 5000 });
      if (r.ok) { this.real = true; this.level = r.level; this.muted = !!r.muted; }
      else if (!r.network) this.real = false;
      this.draw();
    },
    draw() {
      const el = $("#volTile");
      el.classList.toggle("keys-only", !this.real);
      const lvl = this.real && !this.muted && this.level !== null ? this.level : 0;
      $("#volFill").style.height = lvl + "%";
      el.classList.toggle("low", lvl < 24);
      el.classList.toggle("high", lvl > 84);
      setIcon($("#volIcon"), this.real && this.muted ? "mute" : "vol");
      $("#volLabel").textContent = !this.real || this.level === null ? t("home.volume")
        : this.muted ? t("home.muted") : t("home.volume") + " " + pct(this.level);
      el.setAttribute("aria-valuenow", String(this.level === null ? 0 : this.level));
    },
    set(v) {
      v = clamp(v, 0, 100);
      if (!this.real) {  // no level from Windows: each step of the slide is one press of a volume key
        const steps = Math.trunc((v - this.virtual) / 4);
        for (let i = 0; i < Math.abs(steps); i++) input.send(steps > 0 ? "media.volume_up" : "media.volume_down");
        this.virtual = clamp(this.virtual + steps * 4, 0, 100);
        return;
      }
      const unmute = this.muted && v > 0;
      this.level = Math.round(v);
      if (unmute) this.muted = false;
      this.draw();
      input.merged(this, async () => {
        const r = await api.cmd("media.volume_set", { level: this.level, ...(unmute ? { muted: false } : {}) }, { timeout: 5000, quiet: true });
        if (r && !r.ok && !r.network) { this.real = false; this.draw(); }  // Windows won't set it: use the volume keys from now on
        return r;
      });
    },
    toggleMute() {
      buzz(8);
      if (!this.real) { input.send("media.mute"); return; }
      this.muted = !this.muted;
      this.draw();
      input.send("media.volume_set", { muted: this.muted }).then((r) => {
        if (r && !r.ok && !r.network) { this.real = false; this.draw(); input.send("media.mute"); }
      });
    },
  };

  // the mouse tile sets the pointer speed
  const speedTile = {
    init() {
      slideTile($("#speedTile"), {
        get: () => (settings.speed() - 0.6) / 2.9 * 100,
        set: (v) => { store.set("speed", Math.round((0.6 + clamp(v, 0, 100) / 100 * 2.9) * 10) / 10); this.draw(true); },
        tap: () => toast(t("settings.speed"), t("home.slide_tip")),
        end: () => this.draw(),
      });
    },
    draw(live = false) {
      const p = (settings.speed() - 0.6) / 2.9 * 100;
      $("#speedFill").style.height = p + "%";
      $("#speedTile").classList.toggle("low", p < 24);
      $("#speedTile").classList.toggle("high", p > 84);
      $("#speedTile").setAttribute("aria-valuenow", String(Math.round(p)));
      $("#speedLabel").textContent = live ? pct(p) : t("home.mouse");
    },
  };

  // power: lock at once; sleep, restart and shut down ask first (restart and shut down can wait a while)
  function initPower() {
    for (const b of $$("[data-power]")) {
      b.addEventListener("click", async () => {
        const op = b.dataset.power;
        if (op === "lock") {
          const res = fail(await api.cmd("system.lock"));
          if (res.ok) toast(t("power.locked"));
          return;
        }
        let delay = 0;
        const timing = op === "sleep" ? null : segOf([["0", t("power.now")], ["600", t("power.10m")], ["3600", t("power.1h")]], "0", (v) => { delay = Number(v); });
        const go = await new Promise((done) => {
          let answered = false;
          const finish = (v) => { if (!answered) { answered = true; done(v); dialog.close(); } };
          dialog.open({
            icon: op === "sleep" ? "moon" : op === "restart" ? "restart" : "power",
            tone: op === "sleep" ? "purple" : op === "restart" ? "blue" : "red",
            title: t("power.q_" + op), text: op === "sleep" ? t("power.t_sleep") : t("power.t_off"), body: timing,
            buttons: [{ label: t("power.go_" + op), cls: op === "shutdown" ? "red" : "blue", onclick: () => finish(true) },
              { label: t("common.cancel"), cls: "gray", onclick: () => finish(false) }],
            onClose: () => { if (!answered) { answered = true; done(false); } },
          });
        });
        if (!go) return;
        const res = fail(await api.cmd("system." + op, delay ? { delay } : {}));
        if (!res.ok) return;
        if (op === "sleep") { toast(res.message || t("common.done")); return; }
        const when = t(delay === 600 ? "power.in10" : delay === 3600 ? "power.in60" : "power.soon");
        dialog.open({
          icon: "clock", tone: op === "restart" ? "blue" : "red",
          title: t(op === "restart" ? "power.restart_at" : "power.off_at", { when }), text: t("power.can_cancel"),
          buttons: [{ label: t("power.cancel"), cls: "gray", onclick: async () => {
            const r = fail(await api.cmd("system.cancel_shutdown"));
            dialog.close();
            if (r.ok) toast(t("power.cancelled"));
          } }, { label: t("common.ok"), cls: "blue", onclick: () => dialog.close() }],
        });
      });
    }
  }

  // ------------------------------------------------------------------ typing
  const SPECIAL = [
    { k: "keys.escape", label: "Esc" }, { k: "keys.tab", icon: "tab", aria: "Tab" }, { k: "keys.delete", label: "Del", repeat: true }, { k: "keys.backspace", icon: "backspace", repeat: true, aria: "Backspace" },
    { k: "keys.home", label: "Home" }, { k: "keys.up", icon: "up", repeat: true, aria: "Up" }, { k: "keys.end", label: "End" }, { k: "keys.page_up", label: "PgUp" },
    { k: "keys.left", icon: "left", repeat: true, aria: "Left" }, { k: "keys.down", icon: "down", repeat: true, aria: "Down" }, { k: "keys.right", icon: "right", repeat: true, aria: "Right" }, { k: "keys.page_down", label: "PgDn" },
    { combo: ["win"], icon: "grid", t: "k.win" }, { k: "keys.space", t: "k.space", span: 2, text: true }, { k: "keys.enter", icon: "enter", aria: "Enter" },
  ];
  const MAIN_SC = [
    { k: "keys.copy", t: "sc.copy", icon: "copy" }, { k: "keys.paste", t: "sc.paste", icon: "paste" }, { k: "keys.cut", t: "sc.cut", icon: "cut" },
    { k: "keys.undo", t: "sc.undo", icon: "undo" }, { k: "keys.select_all", t: "sc.select_all", icon: "selectall" },
  ];
  const MORE_SC = [
    { k: "keys.redo", t: "sc.redo", sub: "Ctrl Y" }, { k: "keys.save", t: "sc.save", sub: "Ctrl S" }, { k: "keys.switch_window", t: "sc.switch", sub: "Alt Tab" },
    { k: "keys.close", t: "sc.close", sub: "Alt F4" }, { combo: ["ctrl", "t"], t: "sc.newtab", sub: "Ctrl T" }, { combo: ["ctrl", "w"], t: "sc.closetab", sub: "Ctrl W" },
    { combo: ["f5"], t: "sc.refresh", sub: "F5" }, { k: "keys.show_desktop", t: "sc.desktop", sub: "Win D" }, { k: "keys.run", t: "sc.run", sub: "Win R" },
    { combo: ["ctrl", "shift", "esc"], t: "sc.taskmgr", sub: "Ctrl Shift Esc" },
  ];
  function sendKey(item) { return item.combo ? input.send("keys.combo", { keys: item.combo }) : input.send(item.k); }

  const keyboard = {
    sent: [],          // characters the PC has from the current run of typing
    composing: false,
    mode: store.get("type_mode", "live"),
    init() {
      const grid = $("#specialKeys");
      for (const it of SPECIAL) {
        const b = h("button", { class: it.span ? "w2" : null, type: "button", "data-repeat": it.repeat || null,
          "data-t-aria": it.t || null, "aria-label": it.aria || it.label || (it.t ? t(it.t) : null) });
        if (it.icon) b.append(icon(it.icon));
        if (it.label) b.append(h("span", { text: it.label }));
        if (it.text) b.append(h("span", { "data-t": it.t, text: t(it.t) }));
        bindKey(b, () => sendKey(it));
        grid.append(b);
      }
      $("#mainShortcuts").append(...MAIN_SC.map((it) => {
        const b = h("button", { type: "button" }, h("span", { class: "tg" }, icon(it.icon)), h("span", { "data-t": it.t, text: t(it.t) }));
        b.addEventListener("click", () => sendKey(it));
        return b;
      }));
      $("#moreShortcuts").append(...MORE_SC.map((it) => {
        const b = h("button", { class: "chip", type: "button" }, h("span", { "data-t": it.t, text: t(it.t) }), h("small", { text: it.sub }));
        b.addEventListener("click", () => sendKey(it));
        return b;
      }));
      const area = $("#typeArea");
      area.addEventListener("compositionstart", () => { this.composing = true; });
      area.addEventListener("compositionend", () => { this.composing = false; this.sync(); });
      area.addEventListener("input", () => { if (!this.composing) this.sync(); });
      area.addEventListener("keydown", (e) => this.key(e));
      for (const b of $$("#typeMode button")) b.addEventListener("click", () => this.setMode(b.dataset.v));
      $("#btnSendText").addEventListener("click", () => this.sendAll());
      $("#btnTypeClear").addEventListener("click", () => { area.value = ""; this.sent = []; area.focus(); });
      $("#btnTypeFocus").addEventListener("click", () => area.focus());
      $("#btnClipGet").addEventListener("click", () => clipGet(false));
      $("#btnClipSet").addEventListener("click", clipSet);
      this.setMode(this.mode);
    },
    setMode(m) {
      this.mode = m; store.set("type_mode", m);
      segSet($("#typeMode"), m);
      $("#btnSendText").hidden = m !== "send";
      $("#btnTypeClear").hidden = m === "send";
      $("#typeArea").value = ""; this.sent = [];
      this.hint();
    },
    hint() {
      const el = $("#typeHintText");
      if (!el) return;
      el.textContent = t(this.mode === "live" ? "keys.hint_live" : "keys.hint_send");
      $("#typeHint").classList.toggle("mu", this.mode !== "live");
      $(".dot", $("#typeHint")).hidden = this.mode !== "live";
    },
    push(action, payload) { return input.send(action, payload); },
    /** The PC takes at most 500 deletes and 5000 characters per request: send big edits in parts. */
    edit(del, text) {
      for (; del > 0; del -= 500) this.push("keys.edit", { delete: Math.min(del, 500), text: "" });
      const chars = Array.from(text);
      for (let i = 0; i < chars.length; i += 2000) this.push("keys.edit", { delete: 0, text: chars.slice(i, i + 2000).join("") });
    },
    sync() {
      if (this.mode !== "live") return;
      const area = $("#typeArea");
      const lines = area.value.split("\n");  // a pasted text, or a keyboard that inserts the newline itself
      const last = lines.pop();
      for (const line of lines) {
        this.diff(Array.from(line));
        this.push("keys.enter");
        this.sent = [];
      }
      if (lines.length) area.value = last;
      this.diff(Array.from(last));
    },
    diff(now) {
      const old = this.sent;
      let p = 0;
      while (p < old.length && p < now.length && old[p] === now[p]) p++;
      const del = old.length - p;
      const add = now.slice(p).join("");
      if (!del && !add) return;
      this.sent = now;
      this.edit(del, add);
    },
    key(e) {
      if (this.mode !== "live") {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); this.sendAll(); }
        return;
      }
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault(); this.sync(); this.push("keys.enter");
        $("#typeArea").value = ""; this.sent = [];
      } else if (e.key === "Backspace" && $("#typeArea").value === "") {
        this.push("keys.backspace");
      }
    },
    async sendAll() {
      const area = $("#typeArea");
      const chars = Array.from(area.value);
      if (!chars.length) return;
      let res = { ok: true };
      for (let i = 0; i < chars.length && res.ok; i += 4000) res = await this.push("keys.text", { text: chars.slice(i, i + 4000).join("") });
      if (res.ok) area.value = ""; else fail(res);
    },
  };

  // ------------------------------------------------------------------ live screen
  /* Zooming makes the picture itself bigger (its width grows), so the browser draws the PC's pixels straight at
     the new size instead of stretching a small finished drawing. While zoomed in, the PC also sends the part in
     view at its real pixels, laid over the same spot, so text stays sharp at any zoom. */
  const screenView = {
    running: false, paused: false, url: "", partUrl: "", gen: 0, parts: true, lastBase: 0, ratio: 0,
    zoom: 1, x: 0, y: 0, W: 0, H: 0, bw: 0, bh: 0, rect: null, again: 0,
    full: false, rot: false, rotWait: 0, ovOff: false,
    pts: new Map(), gesture: null, rightNext: false, quality: Number(store.get("quality", 50)) >= 60 ? 80 : 50,
    init() {
      const wrap = $("#screenWrap");
      wrap.addEventListener("pointerdown", (e) => this.down(e));
      wrap.addEventListener("pointermove", (e) => this.move(e));
      wrap.addEventListener("pointerup", (e) => this.up(e));
      wrap.addEventListener("pointercancel", (e) => this.up(e, true));
      wrap.addEventListener("contextmenu", (e) => e.preventDefault());
      $("#scrFit").addEventListener("click", () => this.openFull());
      $("#scrPause").addEventListener("click", () => this.togglePause());
      $("#scrKeyboard").addEventListener("click", () => this.typeField(true));
      $("#scrRight").addEventListener("click", () => this.toggleRight());
      $("#scrZoom").addEventListener("click", () => this.zoomButton());
      // the see-through buttons over the full screen
      $("#ovExit").addEventListener("click", () => this.closeFull());
      $("#ovPause").addEventListener("click", () => this.togglePause());
      $("#ovKeys").addEventListener("click", () => this.typeField(true));
      $("#ovRight").addEventListener("click", () => this.toggleRight());
      $("#ovZoom").addEventListener("click", () => this.zoomButton());
      $("#ovEye").addEventListener("click", () => this.hideButtons(!this.ovOff));
      for (const b of $$("#scrQuality button")) b.addEventListener("click", () => { this.quality = Number(b.dataset.v); store.set("quality", this.quality); this.marks(); });
      const range = $("#scrZoomRange");
      range.addEventListener("input", () => this.setZoom(Number(range.value)));
      const field = $("#scrType");
      let sent = [];
      field.addEventListener("input", () => {
        const now = Array.from(field.value);
        let p = 0;
        while (p < sent.length && p < now.length && sent[p] === now[p]) p++;
        const del = sent.length - p, add = now.slice(p).join("");
        sent = now;
        if (del || add) keyboard.edit(del, add);
      });
      field.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); keyboard.push("keys.enter"); field.value = ""; sent = []; }
        else if (e.key === "Backspace" && !field.value) keyboard.push("keys.backspace");
      });
      field.addEventListener("blur", () => { field.value = ""; sent = []; if (this.full) field.hidden = true; });
      const again = () => this.relayout();
      window.addEventListener("resize", again);
      window.addEventListener("orientationchange", again);
      if (window.visualViewport) window.visualViewport.addEventListener("resize", again);
      document.addEventListener("fullscreenchange", () => this.fsChange());
      document.addEventListener("webkitfullscreenchange", () => this.fsChange());
      this.marks();
      this.pauseMark();
    },
    marks() {
      for (const b of $$("#scrQuality button")) b.setAttribute("aria-pressed", String(Number(b.dataset.v) === this.quality));
      this.zoomMark();
    },
    zoomMark() {
      const r = $("#scrZoomRange");
      r.value = String(this.zoom);
      rangeFill(r);
      $("#scrZoomVal").textContent = pct(this.zoom * 100);
      $("#scrZoom").classList.toggle("on", this.zoom > 1.05);
      $("#ovZoom").classList.toggle("on", this.zoom > 1.05);
    },
    pauseMark() {
      setIcon($("#scrPauseIc"), this.paused ? "play" : "pause");
      $("#scrPauseLbl").textContent = t(this.paused ? "screen.resume" : "screen.pause");
      $("#scrPause").classList.toggle("on", this.paused);
      const ov = $("#ovPause");
      setIcon(ov, this.paused ? "play" : "pause");
      ov.setAttribute("aria-label", t(this.paused ? "screen.resume" : "screen.pause"));
      ov.classList.toggle("on", this.paused);
      this.eyeMark();
      this.sub();
    },
    eyeMark() {
      const eye = $("#ovEye");
      setIcon(eye, this.ovOff ? "eyeoff" : "eye");
      eye.setAttribute("aria-label", t(this.ovOff ? "screen.show" : "screen.hide"));
    },
    sub() {
      const el = $("#scrSub");
      if (el) el.textContent = this.paused ? t("screen.sub_paused") : t("screen.sub", { w: num(pc.w), h: num(pc.h) });
    },
    typeField(focus) {
      const f = $("#scrType");
      f.hidden = false;
      if (focus) f.focus();
    },
    togglePause() {
      this.paused = !this.paused;
      this.pauseMark();
      $("#scrBadge").hidden = true;
      if (this.paused) { this.msg(t("screen.paused")); } else { this.msg(""); this.start(); }
    },
    toggleRight(on = !this.rightNext) {
      this.rightNext = on;
      $("#scrRight").classList.toggle("on", on);
      $("#ovRight").classList.toggle("on", on);
      if (on) toast(t("screen.right_on"));
    },
    zoomButton() { this.setZoom(this.zoom > 1.05 ? 1 : 2.5); },
    msg(text) { $("#screenMsg").textContent = text || ""; },
    start() {
      if (this.running || this.paused) return;
      this.running = true;
      const gen = ++this.gen;
      if (!$("#screenImg").getAttribute("src")) this.msg(t("screen.loading"));
      this.loop(gen);
    },
    stop() { this.running = false; this.gen++; $("#scrBadge").hidden = true; },
    async loop(gen) {
      const img = $("#screenImg");
      let failures = 0;
      while (this.running && gen === this.gen && !this.paused && !document.hidden && nav.page === "screen") {
        const t0 = performance.now();
        // zoomed in: the part in view at the PC's real pixels, and the whole screen again every few seconds
        const part = this.parts && this.zoom > 1.1 && this.url && t0 - this.lastBase < 2500 ? this.region() : null;
        let path;
        if (part) {
          path = `/screen?w=${part.w}&q=${this.quality >= 60 ? 88 : 74}&x=${part.x}&y=${part.y}&rw=${part.fw}&rh=${part.fh}`;
        } else {
          const want = (this.bw || 360) * (window.devicePixelRatio || 1) * (this.parts ? 1 : Math.min(this.zoom, 2));
          path = `/screen?w=${Math.round(clamp(want, 480, 1920))}&q=${this.quality}`;
        }
        const r = await api.req("GET", path, undefined, { raw: true, timeout: 9000, quiet: true });
        if (gen !== this.gen) break;
        let blob = null;
        if (r instanceof Response && r.ok) { try { blob = await r.blob(); } catch { blob = null; } }
        if (gen !== this.gen) break;
        if (blob) {
          failures = 0;
          const size = r.headers.get("X-Screen");
          this.screenSize(size);
          const where = part ? r.headers.get("X-Region") : null;
          if (part && !where) this.parts = false;  // an older PC program: whole frames only
          const url = URL.createObjectURL(blob);
          if (where) await this.showPart(url, where, size, gen);
          else {
            await new Promise((done) => { img.onload = done; img.onerror = done; img.src = url; });
            if (this.url) URL.revokeObjectURL(this.url);
            this.url = url;
            this.lastBase = performance.now();
            const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
            if (ratio && Math.abs(ratio - this.ratio) > 0.005) { this.ratio = ratio; this.layout(); }
          }
          this.msg("");
          $("#scrBadge").hidden = false;
        } else {
          failures += 1;
          if (r instanceof Response && r.status === 401) { api.onLost && api.onLost(); break; }
          this.msg(t("screen.error"));
          $("#scrBadge").hidden = true;
          await sleep(Math.min(4000, 600 * failures));
        }
        const spent = performance.now() - t0;
        await sleep(Math.max(25, 110 - spent));
      }
      if (gen === this.gen) this.running = false;
    },
    /** The PC tells its screen size with every frame: taps stay right after a resolution change. */
    screenSize(text) {
      const v = String(text || "").split(",").map(Number);
      if (v.length === 2 && v[0] > 0 && v[1] > 0 && (v[0] !== pc.w || v[1] !== pc.h)) { pc.w = v[0]; pc.h = v[1]; this.sub(); }
    },
    /** The part of the PC screen in view plus a margin (a small pan stays sharp), as fractions, and the width
        in phone pixels that it covers. */
    region() {
      const sw = this.bw * this.zoom, sh = this.bh * this.zoom;
      const vw = Math.min(1, this.W / sw), vh = Math.min(1, this.H / sh);
      const vx = Math.max(0, -this.x / sw), vy = Math.max(0, -this.y / sh);
      const x0 = clamp(vx - vw * 0.12, 0, 1), y0 = clamp(vy - vh * 0.12, 0, 1);
      const x1 = clamp(vx + vw * 1.12, 0, 1), y1 = clamp(vy + vh * 1.12, 0, 1);
      const f = (n) => n.toFixed(4);
      return { x: f(x0), y: f(y0), fw: f(x1 - x0), fh: f(y1 - y0),
        w: Math.round(clamp((x1 - x0) * sw * (window.devicePixelRatio || 1), 64, 4096)) };
    },
    /** Lay the sharp part over the same spot of the whole-screen picture. */
    async showPart(url, where, size, gen) {
      const v = (where + "," + size).split(",").map(Number);  // the part's x, y, w, h, then the screen's w, h
      const pre = new Image();
      await new Promise((done) => { pre.onload = done; pre.onerror = done; pre.src = url; });
      if (gen !== this.gen || this.zoom <= 1.1 || v.length < 6 || !(v[4] > 0 && v[5] > 0) || !pre.naturalWidth) {
        URL.revokeObjectURL(url);
        return;
      }
      const det = $("#screenDetail"), s = det.style;
      s.left = (100 * v[0] / v[4]) + "%"; s.top = (100 * v[1] / v[5]) + "%";
      s.width = (100 * v[2] / v[4]) + "%"; s.height = (100 * v[3] / v[5]) + "%";
      det.src = url;  // already loaded above, so it shows at once in its new place
      det.hidden = false;
      if (this.partUrl) URL.revokeObjectURL(this.partUrl);
      this.partUrl = url;
    },
    /** Size the frame (the card on the page, or the whole phone in full screen) and fit the picture in it. */
    layout() {
      const page = $("#page-screen"), wrap = $("#screenWrap");
      if (page.hidden) return;
      const a = this.ratio || (pc.w && pc.h ? pc.w / pc.h : 16 / 9);
      let W, H, rot = false;
      if (this.full) {
        const pw = page.clientWidth, ph = page.clientHeight;
        if (!pw || !ph) return;
        // a wide PC screen on an upright phone that was not turned for us: lay the picture on its side
        rot = Date.now() >= this.rotWait && Math.min(ph, pw * a) > 1.15 * Math.min(pw, ph * a);
        W = rot ? ph : pw;
        H = rot ? pw : ph;
        wrap.style.width = rot ? W + "px" : "";
        wrap.style.height = rot ? H + "px" : "";
        wrap.style.left = rot ? pw + "px" : "";
        wrap.style.transform = rot ? "rotate(90deg)" : "";
      } else {
        wrap.style.width = wrap.style.left = wrap.style.transform = "";
        W = wrap.clientWidth;
        if (!W) return;
        const cap = innerWidth > innerHeight ? Math.max(160, page.clientHeight - 90) : 1e6;  // phone on its side
        H = Math.round(Math.max(120, Math.min(W / a, cap)));
        wrap.style.height = H + "px";
      }
      if (rot !== this.rot) { this.rot = rot; wrap.classList.toggle("rot", rot); }
      // the see-through buttons: 44px, smaller when six of them would not fit the height
      wrap.style.setProperty("--ob", Math.max(30, Math.min(44, Math.floor((H - 16) / 7.2))) + "px");
      this.W = W; this.H = H;
      this.bw = Math.min(W, H * a); this.bh = this.bw / a;
      this.apply();
    },
    relayout() {
      if (this.again) return;
      this.again = requestAnimationFrame(() => { this.again = 0; this.layout(); });
    },
    apply() {
      const sw = this.bw * this.zoom, sh = this.bh * this.zoom;
      this.x = sw <= this.W ? (this.W - sw) / 2 : clamp(this.x, this.W - sw, 0);
      this.y = sh <= this.H ? (this.H - sh) / 2 : clamp(this.y, this.H - sh, 0);
      const d = window.devicePixelRatio || 1, px = (v) => Math.round(v * d) / d + "px";  // whole phone pixels
      const st = $("#screenStage").style;
      st.width = px(sw); st.height = px(sh);
      st.transform = `translate(${px(this.x)}, ${px(this.y)})`;
      if (this.zoom <= 1.1) $("#screenDetail").hidden = true;
      this.zoomMark();
    },
    /** Zoom around a point of the frame (its middle by default). */
    setZoom(z, cx = this.W / 2, cy = this.H / 2) {
      z = clamp(z, 1, 5);
      this.x = cx - (cx - this.x) * (z / this.zoom);
      this.y = cy - (cy - this.y) * (z / this.zoom);
      this.zoom = z;
      this.apply();
    },
    /** The square button: the PC screen fills the phone, with see-through buttons over it. */
    openFull() { if (!this.full) nav.go("screen", { full: 1 }); },  // a step of its own, so Back leaves it
    closeFull() {
      if (history.state && history.state.full) history.back();
      else this.setFull(false);
    },
    setFull(on) {
      on = !!on;
      if (on === this.full) return;
      this.full = on;
      $("#page-screen").classList.toggle("full", on);
      $("#scrOv").hidden = !on;
      $("#scrType").hidden = true;
      this.hideButtons(false);
      this.gesture = null;
      this.pts.clear();
      this.zoom = 1;
      const wide = (this.ratio || (pc.w && pc.h ? pc.w / pc.h : 16 / 9)) > 1.1;
      const app = window.WRApp && typeof window.WRApp.immersive === "function" ? window.WRApp : null;
      this.rotWait = 0;
      if (APP_V3) {  // the app hides the phone's bars and turns it sideways for a wide screen
        location.href = "wifiremote://full?on=" + (on ? 1 : 0) + "&wide=" + (wide ? 1 : 0);
        if (on && wide) this.rotWait = Date.now() + 900;
      } else if (app) {  // so does v2.1, through its bridge
        try { app.immersive(on, on && wide); if (on) this.rotWait = Date.now() + 900; } catch { /* an older app */ }
      }
      if (on && !app && !APP_V3) this.fsEnter(wide);
      if (!on) this.fsLeave();
      this.layout();
      if (this.rotWait) setTimeout(() => this.layout(), 950);
    },
    fsEnter(wide) {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!req || !(document.fullscreenEnabled || document.webkitFullscreenEnabled)) return;
      this.rotWait = Date.now() + 900;
      const settle = () => { this.rotWait = 0; this.layout(); };
      const turn = () => {
        const o = screen.orientation;
        if (wide && o && o.lock) o.lock("landscape").then(() => this.layout(), settle);
        else settle();
      };
      try {
        const p = req.call(el, { navigationUI: "hide" });
        if (p && p.then) p.then(turn, settle); else turn();
      } catch { this.rotWait = 0; }
    },
    fsLeave() {
      try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch { /* not turned */ }
      if (!(document.fullscreenElement || document.webkitFullscreenElement)) return;
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      try { const p = exit && exit.call(document); if (p && p.catch) p.catch(() => {}); } catch { /* already out */ }
    },
    fsChange() {
      const fs = document.fullscreenElement || document.webkitFullscreenElement;
      if (!fs && this.full) this.closeFull();  // the phone's Back key ended full screen: leave ours too
      this.relayout();
    },
    /** The eye: hide the buttons over the full screen (the eye itself stays, faint). */
    hideButtons(off) {
      this.ovOff = off;
      $("#scrOv").classList.toggle("off", off);
      this.eyeMark();
    },
    /** A touch in the frame's own terms (the frame may lie on its side). */
    local(e) {
      const r = this.rect || $("#screenWrap").getBoundingClientRect();
      return this.rot ? { x: e.clientY - r.top, y: r.right - e.clientX } : { x: e.clientX - r.left, y: e.clientY - r.top };
    },
    /** A point of the frame -> PC screen pixel. */
    point(lx, ly) {
      const sw = this.bw * this.zoom, sh = this.bh * this.zoom;
      if (!sw || !sh || !pc.w || !pc.h) return null;
      const fx = (lx - this.x) / sw, fy = (ly - this.y) / sh;
      if (fx < 0 || fy < 0 || fx > 1 || fy > 1) return null;
      return { x: Math.round(fx * pc.w), y: Math.round(fy * pc.h) };
    },
    ring(lx, ly) {
      const el = h("span", { class: "tap-ring" });
      el.style.left = lx + "px"; el.style.top = ly + "px";
      $("#screenWrap").append(el);
      setTimeout(() => el.remove(), 520);
    },
    down(e) {
      if (e.target.closest && e.target.closest(".scr-ov button")) return;  // a button over the full screen
      e.preventDefault();
      const wrap = $("#screenWrap");
      try { wrap.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
      if (!this.pts.size) this.rect = wrap.getBoundingClientRect();
      if (this.full) { const f = $("#scrType"); if (!f.hidden && document.activeElement !== f) f.hidden = true; }
      const q = this.local(e);
      this.pts.set(e.pointerId, q);
      if (this.pts.size === 1) {
        const g = { kind: "tap", x0: q.x, y0: q.y, t0: performance.now(), long: false, timer: 0, lastMove: 0 };
        g.timer = setTimeout(() => {
          if (this.gesture === g && g.kind === "tap") {  // held still: right-click there
            g.long = true; const p = this.point(g.x0, g.y0);
            if (p) { buzz(15); this.ring(g.x0, g.y0); input.send("mouse.click", { ...p, button: "right" }); }
          }
        }, 520);
        this.gesture = g;
      } else if (this.pts.size === 2) {
        if (this.gesture) clearTimeout(this.gesture.timer);
        if (this.gesture && this.gesture.kind === "drag") input.send("mouse.up", { button: "left" });
        const [a, b] = [...this.pts.values()];
        this.gesture = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, x0: this.x, y0: this.y };
      }
    },
    move(e) {
      const p = this.pts.get(e.pointerId);
      if (!p) return;
      const q = this.local(e);
      p.x = q.x; p.y = q.y;
      const g = this.gesture;
      if (!g) return;
      if (g.kind === "pinch" && this.pts.size >= 2) {
        const [a, b] = [...this.pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const zoom = clamp(g.z0 * d / g.d0, 1, 5);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;  // keep the point under the fingers in place
        this.x = g.mx - (g.mx - g.x0) * (zoom / g.z0) + (mx - g.mx);
        this.y = g.my - (g.my - g.y0) * (zoom / g.z0) + (my - g.my);
        this.zoom = zoom;
        this.apply();
        return;
      }
      if (g.long) return;
      const dist = Math.hypot(q.x - g.x0, q.y - g.y0);
      if (g.kind === "tap" && dist > 10) {
        clearTimeout(g.timer);
        if (this.zoom > 1.05) { g.kind = "pan"; g.px = q.x; g.py = q.y; }
        else {
          const start = this.point(g.x0, g.y0);
          if (!start) { g.kind = "none"; return; }
          g.kind = "drag";
          input.send("mouse.down", { ...start, button: "left" });
        }
      }
      if (g.kind === "pan") {
        this.x += q.x - g.px; this.y += q.y - g.py; g.px = q.x; g.py = q.y; this.apply();
      } else if (g.kind === "drag") {
        const now = performance.now();
        if (now - g.lastMove > 30) { g.lastMove = now; const pt = this.point(q.x, q.y); if (pt) pointerTo.set(pt); }
      }
    },
    up(e, cancelled = false) {
      if (!this.pts.has(e.pointerId)) return;
      const p = this.pts.get(e.pointerId);
      this.pts.delete(e.pointerId);
      const g = this.gesture;
      if (!g) return;
      if (g.kind === "pinch") { if (this.pts.size === 0) this.gesture = null; return; }
      if (this.pts.size > 0) return;
      clearTimeout(g.timer);
      this.gesture = null;
      if (cancelled) { if (g.kind === "drag") input.send("mouse.up", { button: "left" }); return; }
      if (g.kind === "drag") {
        const q = this.point(p.x, p.y);
        input.send("mouse.up", { ...(q || {}), button: "left" });
      } else if (g.kind === "tap" && !g.long) {
        const q = this.point(g.x0, g.y0);
        if (!q) return;
        this.ring(g.x0, g.y0);
        const button = this.rightNext ? "right" : "left";
        if (this.rightNext) this.toggleRight(false);
        input.send("mouse.click", { ...q, button, detect: button === "left" }).then((res) => {
          if (res && res.text_input) this.typeField(false);  // a text field got the focus: offer the keyboard
        });
      }
    },
  };
  nav.hooks.screen = {
    enter: (st) => { screenView.setFull(!!(st && st.full)); screenView.layout(); screenView.sub(); screenView.start(); },
    leave: () => { screenView.setFull(false); screenView.stop(); },
  };
  nav.hooks.pad = { leave: () => hold.release() };

  // ------------------------------------------------------------------ assistant
  const ask = {
    mode: "agent", busy: false, poll: 0, tipShown: false,
    init() {
      $("#askForm").addEventListener("submit", (e) => { e.preventDefault(); this.send(); });
      for (const b of $$("#askMode button")) b.addEventListener("click", () => this.setMode(b.dataset.v));
      $("#btnAskClear").addEventListener("click", () => this.clear());
      $("#btnMic").addEventListener("click", () => this.voice());
      $("#askConfirm").addEventListener("change", async (e) => {
        const v = e.target.checked ? "always" : "smart";
        const r = fail(await api.post("/config", { confirm_mode: v }));
        if (r.ok) pc.confirmMode = v; else e.target.checked = pc.confirmMode === "always";
      });
      this.setMode("agent");
    },
    voice() {
      $("#askInput").focus();
      if (!this.tipShown) { this.tipShown = true; toast(t("ask.voice"), t("ask.voice_tip")); }
    },
    setMode(m) {
      this.mode = m;
      segSet($("#askMode"), m);
      $("#askInput").placeholder = t(m === "control" ? "ask.placeholder_ctl" : "ask.placeholder");
    },
    intro() {
      const el = $("#askIntro");
      if (!el) return;
      el.textContent = t(pc.ai ? "ask.intro_ai" : "ask.intro_basic");
      $("#askSub").textContent = pc.ai ? t("ask.sub_ai", { p: pc.aiLabel || "AI" }) : t("ask.sub_basic");
      $("#askChips").replaceChildren(...t("ask.ex").map((x) => h("button", { class: "chip", type: "button", text: x,
        onclick: () => { $("#askInput").value = x; this.send(); } })));
      $("#askInput").placeholder = t(this.mode === "control" ? "ask.placeholder_ctl" : "ask.placeholder");
    },
    clear() {
      const logEl = $("#askLog");
      for (const n of [...logEl.children]) if (n.id !== "askEmpty") n.remove();
      $("#askEmpty").hidden = false;
    },
    log(...nodes) {
      $("#askEmpty").hidden = true;
      const logEl = $("#askLog");
      for (const n of nodes) logEl.append(n);
      paintIcons(logEl);
      requestAnimationFrame(() => { logEl.scrollTop = logEl.scrollHeight; });
    },
    status(text) {
      $("#askStatus").hidden = !text;
      $("#askStatusText").textContent = text || "";
    },
    async send() {
      const field = $("#askInput");
      const text = field.value.trim();
      if (!text || this.busy) return;
      field.value = "";
      this.log(h("div", { class: "me", text }));
      if (this.mode === "control") return this.startControl(text);
      await this.run(() => api.post("/agent", { text, source: "text", ask: true }, { timeout: 200000 }));
    },
    async run(call) {
      this.busy = true;
      $("#askSend").disabled = true;
      this.status(t("ask.working"));
      clearInterval(this.poll);
      this.poll = setInterval(async () => {
        const st = await api.get("/agent/status", { quiet: true, timeout: 4000 });
        if (st.ok && st.busy && this.busy) this.status(st.text + (st.seconds > 3 ? ` · ${num(st.seconds)}` : ""));
      }, 1200);
      const res = await call();
      clearInterval(this.poll);
      this.busy = false;
      $("#askSend").disabled = false;
      this.status("");
      this.render(res);
    },
    render(res) {
      const card = h("div", { class: "pcm" });
      if (!res.ok) {
        card.append(h("div", { class: "msg-text", text: res.error || t("err.network") }));
        if (res.ai_error) card.append(this.aiError(res.ai_error));
        return this.log(card);
      }
      const reply = res.question && res.kind !== "plan" ? "" : (res.reply || "");
      if (res.kind === "plan" || res.kind === "choose" || res.kind === "ask") {
        if (res.reply && res.question && res.reply !== res.question && res.kind !== "plan") card.append(h("div", { class: "msg-text", text: res.reply }));
        card.append(h("div", { class: "msg-text", text: res.kind === "plan" ? res.question : res.question || res.reply }));
      } else if (reply) {
        card.append(h("div", { class: "ok-line" }, icon("check"), h("span", { class: "msg-text", text: reply })));
      }
      if (Array.isArray(res.progress) && res.progress.length) card.append(this.results(res.progress));
      if (res.kind === "plan") card.append(this.plan(res, card));
      if (res.kind === "choose") card.append(this.choose(res, card));
      if (res.kind === "ask") card.append(this.question(res, card));
      if (res.kind === "done" && Array.isArray(res.results) && res.results.length) card.append(this.results(res.results));
      if (res.notice) card.append(h("div", { class: "msg-small", text: res.notice }));
      if (res.searched) card.append(h("div", { class: "msg-small", text: res.searched }));
      if (res.ai_error) card.append(this.aiError(res.ai_error));
      this.log(card);
    },
    aiError(e) {
      return h("div", { class: "note warn" },
        h("b", { text: e.title || "" }), h("div", { text: `${t("ask.fix")} ${e.hint || ""}` }),
        h("div", { class: "acts" }, h("button", { class: "btn gray", type: "button", onclick: () => tool.open("ai"), text: t("ask.open_settings") })));
    },
    results(list) {
      return h("div", { class: "step-list" }, list.map((r) => h("div", {},
        h("div", { class: "ok-line" + (r.ok ? "" : " fail") }, icon(r.ok ? "check" : "close"), h("span", { text: r.title || "" })),
        r.output ? h("pre", { text: r.output }) : null)));
    },
    lock(card) { for (const b of $$("button, input", card)) b.disabled = true; },
    plan(res, card) {
      const box = h("div", { class: "step-list" });
      for (const s of res.steps || []) {
        box.append(h("div", { class: "step-item" + (s.danger ? " danger" : "") },
          h("b", { text: s.title }),
          s.detail ? h("small", { text: s.detail }) : null,
          s.danger ? h("span", { class: "tag danger", text: t("ask.danger") }) : null,
          s.preview ? h("pre", { text: s.preview }) : null));
      }
      if (Array.isArray(res.notes) && res.notes.length) box.append(h("div", { class: "msg-small", text: res.notes.join("\n") }));
      const go = (approve, full = false) => { this.lock(card); this.run(() => api.post("/agent/confirm", { plan_id: res.plan_id, approve, full_access: full }, { timeout: 200000 })); };
      box.append(h("div", { class: "acts" },
        h("button", { class: "btn " + (res.danger ? "red" : "blue"), type: "button", onclick: () => go(true), text: t("ask.run") }),
        res.multi ? h("button", { class: "btn gray", type: "button", onclick: () => go(true, true), text: t("ask.run_all") }) : null,
        h("button", { class: "btn gray", type: "button", onclick: () => go(false), text: t("ask.cancel") })));
      return box;
    },
    choose(res, card) {
      const pick = (i) => { this.lock(card); this.run(() => api.post("/agent/confirm", { plan_id: res.plan_id, approve: true, choice: i }, { timeout: 200000 })); };
      return h("div", { class: "step-list" },
        (res.options || []).map((o, i) => h("button", { class: "opt", type: "button", onclick: () => pick(i) }, h("b", { text: o.label }), o.detail ? h("small", { text: o.detail }) : null)),
        h("div", { class: "acts" }, h("button", { class: "btn gray", type: "button", text: t("ask.cancel"),
          onclick: () => { this.lock(card); this.run(() => api.post("/agent/confirm", { plan_id: res.plan_id, approve: false })); } })));
    },
    question(res, card) {
      const send = (payload) => { this.lock(card); this.run(() => api.post("/agent/confirm", { plan_id: res.plan_id, approve: true, ...payload }, { timeout: 200000 })); };
      const box = h("div", { class: "step-list" }, (res.options || []).map((o, i) => h("button", { class: "opt", type: "button", onclick: () => send({ choice: i }) }, h("b", { text: o }))));
      if (res.text !== false) {
        const field = h("input", { class: "field", placeholder: t("ask.answer_ph") });
        box.append(h("form", { class: "answer", onsubmit: (e) => { e.preventDefault(); if (field.value.trim()) send({ answer: field.value.trim() }); } },
          field, h("button", { class: "btn blue", type: "submit", text: t("ask.answer") })));
      }
      if (res.help) box.append(h("a", { href: res.help, target: "_blank", rel: "noopener noreferrer", class: "small", text: t("ask.more_help") }));
      box.append(h("div", { class: "acts" }, h("button", { class: "btn gray", type: "button", text: t("ask.cancel"),
        onclick: () => { this.lock(card); this.run(() => api.post("/agent/confirm", { plan_id: res.plan_id, approve: false })); } })));
      return box;
    },

    // "do it on the screen": the AI looks at the screen and clicks / types until the goal is reached
    async startControl(goal) {
      const res = await api.post("/control/start", { goal }, { timeout: 20000 });
      if (!res.ok) return this.log(h("div", { class: "pcm" }, h("div", { class: "msg-text", text: res.error || t("ctl.need_ai") })));
      const card = h("div", { class: "pcm" });
      this.log(card);
      this.watchControl(res.id, card);
    },
    async watchControl(id, card) {
      let last = "";
      for (;;) {
        const st = await api.get("/control/status?task=" + encodeURIComponent(id), { quiet: true, timeout: 6000 });
        if (st.ok) {
          const sig = JSON.stringify([st.state, st.round, st.note, st.question, st.result, st.error]);
          if (sig !== last) { last = sig; this.drawControl(st, card); }
          if (!st.running) break;
        }
        if (!card.isConnected) break;
        await sleep(1500);
      }
    },
    drawControl(st, card) {
      const state = st.state || "working";
      const tagKind = { done: "ok", error: "danger", stopped: "", asking: "warn" }[state] || "";
      const nodes = [h("div", { class: "ctl-head" },
        h("span", { class: "tag " + tagKind, text: t("ctl." + state) }),
        st.round ? h("span", { class: "small faint", text: t("ctl.round", { n: num(st.round), max: num(st.max_rounds || "?") }) }) : null)];
      nodes.push(h("div", { class: "msg-text", text: st.goal || "" }));
      if (st.note) nodes.push(h("div", { class: "msg-small", text: st.note }));
      if (st.result) nodes.push(h("div", { class: "msg-text", text: st.result }));
      if (st.error) nodes.push(h("div", { class: "note danger", text: st.error }));
      if (st.ai_error) nodes.push(this.aiError(st.ai_error));
      const q = st.question;
      if (q && state === "asking") {
        nodes.push(h("div", { class: "msg-text", text: q.question || "" }));
        const send = (payload) => api.post("/control/answer", { task: st.id, ...payload });
        nodes.push(h("div", { class: "step-list" }, (q.options || []).map((o, i) => h("button", { class: "opt", type: "button", onclick: () => send({ choice: i }) }, h("b", { text: o })))));
        const field = h("input", { class: "field", placeholder: t("ask.answer_ph") });
        nodes.push(h("form", { class: "answer", onsubmit: (e) => { e.preventDefault(); if (field.value.trim()) send({ answer: field.value.trim() }); } },
          field, h("button", { class: "btn blue", type: "submit", text: t("ask.answer") })));
      }
      if (st.running) {
        nodes.push(h("div", { class: "acts" },
          state === "paused"
            ? h("button", { class: "btn gray", type: "button", onclick: () => api.post("/control/resume", { task: st.id }), text: t("ctl.resume") })
            : h("button", { class: "btn gray", type: "button", onclick: () => api.post("/control/pause", { task: st.id }), text: t("ctl.pause") }),
          h("button", { class: "btn red", type: "button", onclick: () => api.post("/control/stop", { task: st.id }), text: t("ctl.stop") })));
      }
      card.replaceChildren(...nodes);
    },
  };
  nav.hooks.ask = { enter: () => ask.intro() };

  // ------------------------------------------------------------------ clipboard
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => false);
    const area = h("textarea", { class: "field copy-buffer" });  // iOS copies only from an editable field
    area.value = text;
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return Promise.resolve(ok);
  }

  async function clipGet(copyFirst) {
    const res = fail(await api.cmd("clipboard.get", { copy_first: copyFirst }));
    if (!res.ok) return;
    const text = res.text || "";
    const box = h("textarea", { class: "field mono", rows: 7, readonly: true });
    box.value = text;
    dialog.open({
      icon: "paste", tone: "blue", title: t("clip.get_title"), text: text ? "" : t("clip.empty"), body: text ? box : null,
      buttons: [
        text ? { label: t("common.copy"), cls: "blue", onclick: async () => { box.select(); const ok = await copyText(text); toast(ok ? t("common.copied") : t("common.copy")); } } : null,
        { label: t("clip.copy_first"), cls: "gray", onclick: () => clipGet(true) },
      ].filter(Boolean),
    });
  }

  function clipSet() {
    const box = h("textarea", { class: "field", rows: 5 });
    const paste = h("input", { type: "checkbox", class: "sw" });
    dialog.open({
      icon: "upload", tone: "blue", title: t("clip.set_title"),
      body: [box, h("label", { class: "toggle-row" }, h("span", { text: t("clip.paste") }), paste)],
      buttons: [{ label: t("keys.send"), cls: "blue", onclick: async () => {
        const res = fail(await api.cmd("clipboard.set", { text: box.value, paste: paste.checked }));
        if (res.ok) { toast(t("clip.sent")); dialog.close(); }
      } }, { label: t("common.cancel"), cls: "gray", onclick: () => dialog.close() }],
    });
    setTimeout(() => box.focus(), 60);
  }

  // ------------------------------------------------------------------ tool pages
  const TOOLS = {};

  TOOLS.terminal = async () => {
    const myGen = tool.gen;
    tool.head(t("term.title"), "…");
    let shell = store.get("shell", "cmd");
    let cwd = "";
    const seg = segOf([["cmd", "CMD"], ["powershell", "PowerShell"]], shell, (v) => { shell = v; store.set("shell", v); });
    const out = h("div", { class: "term", "aria-live": "polite" });
    const write = (text, cls) => { out.append(h("div", { class: cls || "", text })); out.scrollTop = out.scrollHeight; };
    const prompt = () => (shell === "cmd" ? (cwd || "C:\\") + ">" : "PS " + (cwd || "C:\\") + ">");
    const setCwd = (c) => { if (c) { cwd = c; tool.sub(c); } };
    write(t("term.hello"), "dim");
    const field = h("input", { class: "field", placeholder: t("term.ph"), autocapitalize: "off", autocorrect: "off", spellcheck: "false", enterkeyhint: "go", autocomplete: "off" });
    const hist = store.get("term_hist", []);
    let hpos = hist.length;

    async function run(cmd, confirm = false, windowed = false) {
      out.append(h("div", {}, h("span", { class: "p", text: prompt() + " " }), cmd));
      out.scrollTop = out.scrollHeight;
      const res = await api.post("/terminal/run", { command: cmd, shell, confirm, window: windowed }, { timeout: 135000 });
      if (tool.gen !== myGen) return;
      if (res.cwd) setCwd(res.cwd);
      if (res.confirm) {
        const box = h("div", { class: "note " + (res.danger ? "danger" : "warn") },
          h("div", { text: t("term.confirm", { reason: res.reason || "" }) }),
          h("div", { class: "acts" },
            h("button", { class: "btn " + (res.danger ? "red" : "blue"), type: "button", text: t("term.run_anyway"), onclick: () => { box.remove(); run(cmd, true, windowed); } }),
            h("button", { class: "btn gray", type: "button", text: t("common.cancel"), onclick: () => box.remove() })));
        out.append(box); out.scrollTop = out.scrollHeight;
        return;
      }
      if (!res.ok) { write(res.error || t("err.network"), "err"); return; }
      write(res.output || t("term.no_output"), res.output ? "" : "dim");
      if (res.code) write(`exit ${res.code}`, "dim");
    }
    function submit(windowed = false) {
      const cmd = field.value.trim();
      if (!cmd) return;
      if (hist[hist.length - 1] !== cmd) { hist.push(cmd); while (hist.length > 40) hist.shift(); store.set("term_hist", hist); }
      hpos = hist.length;
      field.value = "";
      run(cmd, false, windowed);
    }
    field.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp" && hpos > 0) { hpos -= 1; field.value = hist[hpos]; e.preventDefault(); }
      if (e.key === "ArrowDown") { hpos = Math.min(hist.length, hpos + 1); field.value = hist[hpos] || ""; e.preventDefault(); }
    });
    const form = h("form", { class: "cmdrow", onsubmit: (e) => { e.preventDefault(); submit(); } },
      field, h("button", { class: "tg", type: "submit", "aria-label": t("term.run") }, icon("enter")));
    const chips = h("div", { class: "chips", dir: "ltr" }, ["ipconfig", "dir", "tasklist", "systeminfo", "cls"].map((c) =>
      h("button", { class: "chip mono", type: "button", text: c, onclick: () => (c === "cls" ? out.replaceChildren() : run(c)) })));
    const win = h("button", { class: "btn tint wide", type: "button", text: t("term.window"), onclick: () => submit(true) });
    tool.body(seg, out, chips, form, win);
    const ls = await api.get("/terminal/ls", { quiet: true });
    if (tool.gen === myGen && ls.cwd) setCwd(ls.cwd);
  };

  const KIND_LOOK = {
    folder: ["folder", "blue"], image: ["image", "green"], video: ["video", "purple"], audio: ["music", "pink"],
    document: ["doc", "blue"], archive: ["archive", "orange"], program: ["app", "gray"], code: ["code", "teal"], file: ["file", "gray"],
  };

  TOOLS.files = async () => {
    const myGen = tool.gen;
    const PLACES = [["Desktop", "screen", "files.desktop"], ["Downloads", "download", "files.downloads"],
      ["Documents", "doc", "files.documents"], ["Pictures", "image", "files.pictures"]];
    let places = {}, items = [], cwd = "", parent = "", more = 0, picked = "";
    const picker = h("input", { type: "file", multiple: true, hidden: true });
    const search = h("input", { class: "field", type: "search", placeholder: t("files.search_ph"), hidden: true, autocomplete: "off" });
    search.addEventListener("input", () => render());
    tool.head(t("files.title"), "", [
      rb("search", t("files.search"), () => { search.hidden = !search.hidden; if (search.hidden) { search.value = ""; render(); } else search.focus(); }),
      rb("upload", t("files.upload"), () => picker.click()),
    ]);
    const placeRow = h("div", { class: "rnd" }, PLACES.map(([key, ic, label]) => h("button", { type: "button", "data-place": key, onclick: () => go(key) },
      h("span", { class: "tg" }, icon(ic)), h("span", { text: t(label) }))));
    const pathText = h("div", { class: "path" });
    const upBtn = h("button", { class: "rb", type: "button", "aria-label": t("files.up"), title: t("files.up"), onclick: () => load("..") }, icon("up"));
    const list = h("div", { class: "lst" });
    const moreNote = h("p", { class: "cap" });
    const prog = h("div", { class: "tile watch", hidden: true });
    const nm = h("div", { class: "nm" });
    const sel = h("div", { class: "sel", hidden: true }, nm,
      h("button", { class: "b", type: "button", onclick: () => openThere() }, icon("screen"), t("files.open")),
      h("button", { class: "b blue", type: "button", onclick: () => save() }, icon("download"), t("files.save")));
    tool.body(placeRow, search, h("div", { class: "pathrow" }, upBtn, pathText), list, moreNote, h("div", { class: "grow" }), prog, sel, picker);

    const marks = () => {
      const here = cwd.replace(/[\\/]+$/, "").toLowerCase();
      for (const b of $$("[data-place]", placeRow)) {
        const p = (places[b.dataset.place] || "").replace(/[\\/]+$/, "").toLowerCase();
        $(".tg", b).classList.toggle("on", !!p && p === here);
      }
    };
    async function load(path) {
      const res = path === undefined ? await api.get("/terminal/ls") : await api.post("/terminal/cd", { path });
      if (tool.gen !== myGen) return;
      if (!res.ok) { fail(res); return; }
      cwd = res.cwd || ""; parent = res.parent || ""; items = res.items || []; more = res.more || 0;
      picked = "";
      const leaf = cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || cwd;
      tool.sub(leaf);
      pathText.textContent = cwd;
      upBtn.disabled = !parent;
      search.value = "";
      render();
      marks();
      $("#toolBody").scrollTop = 0;
    }
    function go(key) {
      const p = places[key];
      if (p) load(p); else load("~/" + key);
    }
    function render() {
      const q = search.value.trim().toLowerCase();
      const shown = q ? items.filter((it) => it.name.toLowerCase().includes(q)) : items;
      list.replaceChildren(...shown.map((it) => {
        const isDir = it.kind === "folder";
        const [ic, tone] = KIND_LOOK[it.kind] || KIND_LOOK.file;
        const row = li({ icon: ic, tone, title: it.name, sub: isDir ? t("files.folder") : size(it.size || 0),
          end: isDir ? chev() : icon("download"), cls: it.name === picked ? "pick" : "",
          onclick: () => { if (isDir) load(it.name); else pick(it.name); } });
        $("b", row).classList.add("ltr-name");
        return row;
      }));
      list.hidden = !shown.length;
      moreNote.textContent = !shown.length ? (q ? t("files.no_match") : t("files.empty")) : more ? t("files.more", { n: num(more) }) : "";
      moreNote.className = shown.length ? "cap" : "empty";
      sel.hidden = !picked;
      nm.replaceChildren(h("b", { text: picked }), t("files.selected"));
    }
    function pick(name) { picked = picked === name ? "" : name; render(); }
    async function openThere() {
      const r = fail(await api.post("/terminal/open", { name: picked }));
      if (r.ok) toast(t("files.opened", { name: picked }));
    }
    async function save() {
      const r = fail(await api.post("/files/ticket", { name: picked }));
      if (!r.ok) return;
      const a = h("a", { href: r.url, download: picked, rel: "noopener" });
      document.body.append(a);
      a.click();
      a.remove();
    }
    picker.addEventListener("change", async () => {
      const fileList = [...picker.files];
      picker.value = "";
      for (const f of fileList) {
        if (tool.gen !== myGen) return;
        await upload(f);
      }
      if (tool.gen === myGen) load();
    });
    function upload(file) {
      return new Promise((done) => {
        const bar = h("i");
        prog.replaceChildren(h("div", { class: "tx" }, h("b", { text: t("files.sending", { name: file.name }) }),
          h("div", { class: "progress" }, bar)), h("span", { class: "t", text: pct(0) }));
        prog.hidden = false;
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/files/upload?name=" + encodeURIComponent(file.name));
        xhr.setRequestHeader("X-Auth-Token", api.token || "");
        xhr.setRequestHeader("X-Lang", lang);
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable) return;
          const p = e.loaded / e.total * 100;
          bar.style.width = p + "%";
          $(".t", prog).textContent = pct(p);
        };
        xhr.onload = () => {
          prog.hidden = true;
          let res = {};
          try { res = JSON.parse(xhr.responseText); } catch { res = {}; }
          if (xhr.status === 200 && res.ok) toast(t("files.sent", { name: res.name || file.name }));
          else toast(res.error || t("err.network"), "", true);
          done();
        };
        xhr.onerror = () => { prog.hidden = true; toast(t("err.network"), "", true); done(); };
        xhr.send(file);
      });
    }
    api.get("/files/places", { quiet: true }).then((r) => { if (r.ok && tool.gen === myGen) { places = r.places || {}; marks(); } });
    await load();
  };

  // ------------------------------------------------------------------ game pad
  const GAME_DEFAULT = { L: "shift", R: "ctrl", A: "space", B: "q", X: "e", Y: "r", stick: "wasd", dpad: "arrows" };
  const KEY_CHOICES = ["space", "shift", "ctrl", "alt", "tab", "esc", "enter", "backspace", "up", "down", "left", "right",
    ..."abcdefghijklmnopqrstuvwxyz", ..."0123456789"];
  const gameMap = () => ({ ...GAME_DEFAULT, ...(store.get("game_map") || {}) });
  const keyLabel = (k) => ({ space: "Space", shift: "Shift", ctrl: "Ctrl", alt: "Alt", tab: "Tab", esc: "Esc", enter: "Enter",
    backspace: "⌫", up: "↑", down: "↓", left: "←", right: "→" })[k] || k.toUpperCase();

  /** Keys held from the game pad. The PC lets a key go by itself if it stops hearing about it, so held keys
      are repeated every 1.5 s; a key held by two buttons is let go only when both are released. */
  const game = {
    counts: new Map(), timer: 0, mouse: new Set(),
    hold(key) {
      const n = this.counts.get(key) || 0;
      this.counts.set(key, n + 1);
      if (n === 0) input.send("keys.hold", { key });
      if (!this.timer) this.timer = setInterval(() => {
        if (!this.counts.size) { clearInterval(this.timer); this.timer = 0; return; }
        for (const k of this.counts.keys()) input.send("keys.hold", { key: k });
      }, 1500);
    },
    release(key) {
      const n = this.counts.get(key) || 0;
      if (n <= 1) { if (n === 1) { this.counts.delete(key); input.send("keys.release", { key }); } }
      else this.counts.set(key, n - 1);
    },
    releaseAll() {
      if (this.counts.size) { this.counts.clear(); input.send("keys.release_all"); }
      for (const b of this.mouse) input.send("mouse.up", { button: b });
      this.mouse.clear();
      clearInterval(this.timer); this.timer = 0;
      for (const el of $$(".gp .down, .kbm .down")) el.classList.remove("down");
    },
  };

  function holdButton(el, getKey) {
    let key = null, pid = null;
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (key) return;
      pid = e.pointerId;
      try { el.setPointerCapture(pid); } catch { /* ignore */ }
      key = getKey();
      game.hold(key);
      el.classList.add("down");
      buzz(6);
    });
    const end = (e) => {
      if (!key || e.pointerId !== pid) return;
      game.release(key);
      key = null; pid = null;
      el.classList.remove("down");
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("lostpointercapture", end);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }
  function holdMouse(el, button) {
    let pid = null;
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      try { el.setPointerCapture(pid); } catch { /* ignore */ }
      input.send("mouse.down", { button });
      game.mouse.add(button);
      el.classList.add("down");
    });
    const end = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      if (game.mouse.delete(button)) input.send("mouse.up", { button });
      el.classList.remove("down");
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("lostpointercapture", end);
  }
  /** A round stick: reports how far it is pushed (-1..1 on each axis) while a finger is on it. */
  function stickOf(el, onMove, onEnd) {
    const knob = $(".knob", el);
    let pid = null, t0 = 0, far = 0;
    const move = (e) => {
      const r = el.getBoundingClientRect();
      const R = r.width / 2, lim = R * 0.62;
      const dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R);
      const d = Math.hypot(dx, dy), k = d > lim ? lim / d : 1;
      far = Math.max(far, d / lim);
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      onMove(clamp(dx / lim, -1, 1), clamp(dy / lim, -1, 1));
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId; t0 = performance.now(); far = 0;
      try { el.setPointerCapture(pid); } catch { /* ignore */ }
      el.classList.add("active");
      move(e);
    });
    el.addEventListener("pointermove", (e) => { if (e.pointerId === pid) move(e); });
    const end = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      el.classList.remove("active");
      knob.style.transform = "";
      onEnd(performance.now() - t0 < 250 && far < 0.3);
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }

  function gamePad() {
    const map = gameMap();
    const btn = (cls, label, sub, key) => {
      const b = h("button", { class: cls, type: "button" }, label, sub ? h("small", { text: sub }) : null);
      holdButton(b, () => gameMap()[key] || key);
      return b;
    };
    const stickL = h("div", { class: "stick" }, h("span", { class: "knob" }), h("small", { text: map.stick === "wasd" ? "WASD" : t("game.arrows") }));
    const stickR = h("div", { class: "stick" }, h("span", { class: "knob" }), h("small", { text: t("game.mouse") }));
    const dpadBtn = (cls, ic, dir) => {
      const b = h("button", { class: cls, type: "button", "aria-label": dir }, icon(ic));
      holdButton(b, () => {
        const wasd = { up: "w", down: "s", left: "a", right: "d" };
        return gameMap().dpad === "wasd" ? wasd[dir] : dir;
      });
      return b;
    };
    // left stick: directions held as keys
    let stickKeys = new Set();
    const setStick = (want) => {
      for (const k of stickKeys) if (!want.has(k)) game.release(k);
      for (const k of want) if (!stickKeys.has(k)) game.hold(k);
      stickKeys = want;
    };
    stickOf(stickL, (nx, ny) => {
      const wasd = gameMap().stick === "wasd", th = 0.38, want = new Set();
      if (ny < -th) want.add(wasd ? "w" : "up");
      if (ny > th) want.add(wasd ? "s" : "down");
      if (nx < -th) want.add(wasd ? "a" : "left");
      if (nx > th) want.add(wasd ? "d" : "right");
      setStick(want);
    }, () => setStick(new Set()));
    // right stick: moves the mouse while pushed, faster the further it goes; a quick tap clicks
    let look = null, raf = 0;
    const tick = () => {
      if (!look || !stickR.isConnected) { look = null; raf = 0; return; }
      const f = settings.speed() * 9;
      const cx = Math.sign(look.x) * Math.abs(look.x) ** 1.7 * f, cy = Math.sign(look.y) * Math.abs(look.y) ** 1.7 * f;
      if (Math.abs(cx) + Math.abs(cy) > 0.05) mover.add(cx, cy);
      raf = requestAnimationFrame(tick);
    };
    stickOf(stickR, (nx, ny) => { look = { x: nx, y: ny }; if (!raf) raf = requestAnimationFrame(tick); },
      (tapped) => { look = null; if (tapped) input.send("mouse.click", { button: "left" }); });
    const pad = h("div", { class: "gp" },
      h("div", { class: "row2" }, btn("sh", "L", keyLabel(map.L), "L"), btn("sh", "R", keyLabel(map.R), "R")),
      h("div", { class: "row2" }, stickL,
        h("div", { class: "mid2" }, btn("", "Tab", null, "tab"), btn("", "Esc", null, "esc")),
        h("div", { class: "abxy" }, btn("y", "Y", keyLabel(map.Y), "Y"), btn("x", "X", keyLabel(map.X), "X"),
          btn("b", "B", keyLabel(map.B), "B"), btn("a", "A", keyLabel(map.A), "A"))),
      h("div", { class: "row2" },
        h("div", { class: "dpad2" }, dpadBtn("u", "up", "up"), dpadBtn("d", "down", "down"), dpadBtn("l", "left", "left"), dpadBtn("r", "right", "right")),
        stickR));
    return [pad, h("p", { class: "cap", text: t("game.map_hint") })];
  }

  function gameKbm() {
    const key = (k, label) => { const b = h("button", { type: "button", class: k.length === 1 ? k : "" }, label || keyLabel(k)); holdButton(b, () => k); return b; };
    const surface = h("div", { class: "surface" }, h("span", { class: "finger", hidden: true }), h("div", { class: "hint", text: t("game.look") }), h("div", { class: "pad-state", hidden: true }));
    makePad(surface);
    const lc = h("button", { type: "button" }, t("game.lclick"));
    const rc = h("button", { type: "button" }, t("game.rclick"));
    holdMouse(lc, "left");
    holdMouse(rc, "right");
    return h("div", { class: "kbm" },
      h("div", { class: "row" }, key("esc"), key("tab"), key("q"), key("e"), key("r"), key("f")),
      h("div", { class: "row" }, key("shift"), key("ctrl"), key("space")),
      h("div", { class: "main" }, h("div", { class: "wasd" }, key("w"), key("a"), key("s"), key("d")), surface),
      h("div", { class: "row" }, lc, rc));
  }

  function gameAi(myGen) {
    const presets = { arrows: ["up", "down", "left", "right", "space", "enter"], wasd: ["w", "a", "s", "d", "space", "shift"],
      all: ["w", "a", "s", "d", "up", "down", "left", "right", "space", "enter", "shift", "ctrl", "e", "q", "r", "f", "esc"] };
    let keys = store.get("game_ai_keys", "arrows"), secs = store.get("game_ai_secs", 120);
    const goal = h("textarea", { class: "field", rows: 3, placeholder: t("game.ai_goal_ph") });
    goal.value = store.get("game_goal", "");
    const status = h("div", { class: "tile watch" });
    const startBtn = h("button", { class: "btn blue wide", type: "button" });
    let running = false;
    const draw = (st) => {
      running = !!st.running;
      status.replaceChildren(h("div", { class: "tx" },
        h("b", {}, running ? h("i", { class: "dot live" }) : null, running ? t("game.ai_step", { n: num(st.step || 0) }) : t("game.ai_idle")),
        h("small", { text: st.error || st.note || (pc.ai ? "" : t("game.ai_need")) })));
      startBtn.textContent = running ? t("game.ai_stop") : t("game.ai_start");
      startBtn.className = "btn wide " + (running ? "red" : "blue");
      home.lit("#tileGame", running);
    };
    startBtn.addEventListener("click", async () => {
      if (running) { draw(await api.post("/game/stop", {})); return; }
      store.set("game_goal", goal.value.trim());
      const res = await api.post("/game/start", { goal: goal.value.trim(), keys: presets[keys], seconds: secs });
      if (!res.ok) { fail(res); return; }
      draw(res);
    });
    const poll = setInterval(async () => {
      if (tool.gen !== myGen) { clearInterval(poll); return; }
      if (document.hidden) return;
      const st = await api.get("/game/status", { quiet: true });
      if (st.ok && tool.gen === myGen) draw(st);
    }, 1500);
    api.get("/game/status", { quiet: true }).then((st) => { if (st.ok && tool.gen === myGen) draw(st); });
    draw({ running: false });
    return [
      h("div", { class: "lbl2", text: t("game.ai_goal") }), goal,
      seclbl(t("game.ai_keys")),
      segOf([["arrows", t("game.k_arrows")], ["wasd", t("game.k_wasd")], ["all", t("game.k_all")]], keys, (v) => { keys = v; store.set("game_ai_keys", v); }),
      seclbl(t("game.ai_time")),
      segOf([["120", t("game.t2")], ["600", t("game.t10")], ["0", t("game.tinf")]], String(secs), (v) => { secs = Number(v); store.set("game_ai_secs", secs); }),
      status, startBtn,
    ];
  }

  TOOLS.game = () => {
    const myGen = tool.gen;
    tool.head(t("game.title"), t("game.sub"), [rb("sliders", t("game.map_title"), () => tool.open("gamemap"))]);
    let mode = store.get("game_mode", "pad");
    const host = h("div", { class: "form-col grow" });
    const draw = () => {
      game.releaseAll();
      host.replaceChildren(...[mode === "pad" ? gamePad() : mode === "kbm" ? gameKbm() : gameAi(myGen)].flat());
      paintIcons(host);
    };
    const seg = segOf([["pad", t("game.pad")], ["kbm", t("game.kbm")], ["ai", t("game.ai")]], mode, (v) => { mode = v; store.set("game_mode", v); draw(); });
    tool.body(seg, host);
    draw();
    const hide = () => { if (document.hidden) game.releaseAll(); };
    document.addEventListener("visibilitychange", hide);
    tool.cleanup = () => { game.releaseAll(); document.removeEventListener("visibilitychange", hide); };
  };

  TOOLS.gamemap = () => {
    tool.head(t("game.map_title"), t("game.sub"));
    const map = gameMap();
    const save = () => store.set("game_map", map);
    const pickKey = (b) => {
      const s = h("select", { class: "field", "aria-label": t("game.button", { b }) }, KEY_CHOICES.map((k) => h("option", { value: k, text: keyLabel(k), selected: k === map[b] || null })));
      s.addEventListener("change", () => { map[b] = s.value; save(); });
      return s;
    };
    const rows = ["A", "B", "X", "Y", "L", "R"].map((b) => h("div", { class: "setrow" }, h("span", { class: "ltr", text: t("game.button", { b }) }), pickKey(b)));
    tool.body(
      lst(li({ icon: "game", tone: "blue", title: t("game.stick"),
        end: segOf([["wasd", "WASD"], ["arrows", t("game.arrows")]], map.stick, (v) => { map.stick = v; save(); }) }),
      li({ icon: "grid", tone: "gray", title: t("game.dpad"),
        end: segOf([["arrows", t("game.arrows")], ["wasd", "WASD"]], map.dpad, (v) => { map.dpad = v; save(); }) })),
      rows,
      h("button", { class: "btn gray wide", type: "button", text: t("game.reset"), onclick: () => { store.del("game_map"); tool.render("gamemap"); } }));
  };

  // ------------------------------------------------------------------ alert me (screen watch)
  TOOLS.notify = async () => {
    const myGen = tool.gen;
    tool.head(t("notify.title"), t("notify.sub"));
    let region = store.get("watch_region", null);
    let mode = store.get("watch_mode", "quiet");
    let st = { running: false }, fetched = 0;
    const timeEl = h("span", { class: "t" });
    const statusTile = h("div", { class: "tile watch", hidden: true });
    const img = h("img", { alt: "" });
    const regionEl = h("span", { class: "region", hidden: true }, h("em", { text: t("notify.region") }));
    const scr = h("div", { class: "pick-scr" }, img, regionEl, h("span", { class: "hint2", text: t("notify.region_hint") }));
    const label = h("input", { class: "field", placeholder: t("notify.label_ph"), autocomplete: "off" });
    label.value = store.get("watch_label", "");
    const help = h("p", { class: "cap" });
    const helpText = () => { help.textContent = t(mode === "change" ? "notify.change_help" : "notify.quiet_help"); };
    const seg = segOf([["quiet", t("notify.quiet")], ["change", t("notify.change")]], mode, (v) => { mode = v; store.set("watch_mode", v); helpText(); });
    helpText();
    const opt = (key, def, ic, tone, title) => li({ icon: ic, tone, title, end: sw(store.get(key, def), (v) => store.set(key, v), title) });
    const wholeBtn = h("button", { class: "btn tint wide", type: "button", onclick: () => setRegion(null) }, icon("fit"), t("notify.whole"));
    const startBtn = h("button", { class: "btn blue wide", type: "button" });
    tool.body(statusTile, scr, wholeBtn,
      h("label", { class: "lbl2", text: t("notify.label") }), label,
      seclbl(t("notify.when")), seg, help,
      lst(opt("notify_sound", true, "bell", "red", t("notify.sound")),
        navigator.vibrate ? opt("notify_vibrate", true, "vibrate", "purple", t("notify.vibrate")) : null,
        opt("notify_shot", false, "image", "blue", t("notify.shot"))),
      startBtn, h("p", { class: "cap", text: t("notify.keep_open") }));

    function setRegion(r, keep = true) {
      region = r;
      if (keep) store.set("watch_region", r);
      regionEl.hidden = !r;
      wholeBtn.hidden = !r;
      if (r) {
        regionEl.style.left = r[0] * 100 + "%"; regionEl.style.top = r[1] * 100 + "%";
        regionEl.style.width = r[2] * 100 + "%"; regionEl.style.height = r[3] * 100 + "%";
      }
    }
    setRegion(region);
    // drag on the picture to choose the area
    let drag = null;
    scr.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      scr.setPointerCapture(e.pointerId);
      const r = scr.getBoundingClientRect();
      drag = { r, x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1), old: region };
    });
    scr.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const x = clamp((e.clientX - drag.r.left) / drag.r.width, 0, 1), y = clamp((e.clientY - drag.r.top) / drag.r.height, 0, 1);
      const box = [Math.min(drag.x, x), Math.min(drag.y, y), Math.abs(x - drag.x), Math.abs(y - drag.y)];
      if (box[2] > 0.01 || box[3] > 0.01) setRegion(box, false);
    });
    const endDrag = () => {
      if (!drag) return;
      const old = drag.old;
      drag = null;
      if (!region || region[2] < 0.03 || region[3] < 0.03) setRegion(old);  // a tap, not a drag
      else setRegion(region.map((v) => Math.round(v * 1000) / 1000));
    };
    scr.addEventListener("pointerup", endDrag);
    scr.addEventListener("pointercancel", endDrag);

    // a fresh picture of the screen every few seconds
    let shotUrl = "";
    async function shot() {
      const r = await api.req("GET", "/screen?w=720&q=50", undefined, { raw: true, timeout: 9000, quiet: true });
      if (tool.gen !== myGen || !(r instanceof Response) || !r.ok) return;
      const url = URL.createObjectURL(await r.blob());
      img.src = url;
      if (shotUrl) URL.revokeObjectURL(shotUrl);
      shotUrl = url;
    }
    const draw = () => {
      statusTile.hidden = !st.running;
      if (st.running) {
        statusTile.replaceChildren(
          h("div", { class: "tx" }, h("b", {}, h("i", { class: "dot live" }), t("notify.running")), h("small", { text: t("notify.watching", { label: st.label || "" }) })),
          timeEl,
          h("button", { class: "tg", type: "button", "aria-label": t("notify.stop"), onclick: stop }, icon("stop")));
      }
      startBtn.textContent = st.running ? t("notify.stop") : t("notify.start");
      startBtn.className = "btn wide " + (st.running ? "red" : "blue");
      home.lit("#tileNotify", !!st.running);
      tickTime();
    };
    const tickTime = () => {
      if (!st.running) return;
      const s = Math.max(0, Math.round((st.elapsed || 0) + (Date.now() - fetched) / 1000));
      const mm = String(Math.floor(s / 60)).padStart(2, "0"), ss = String(s % 60).padStart(2, "0");
      timeEl.textContent = num(mm) + ":" + num(ss);
    };
    async function status() {
      const r = await api.get("/watch/status", { quiet: true });
      if (tool.gen !== myGen || !r.ok) return;
      st = r; fetched = Date.now();
      draw();
    }
    async function stop() {
      const r = fail(await api.post("/watch/stop", {}));
      if (r.ok) { toast(t("notify.stopped")); st = r; fetched = Date.now(); draw(); }
    }
    startBtn.addEventListener("click", async () => {
      if (st.running) return stop();
      const name = label.value.trim() || t("notify.default_label");
      store.set("watch_label", label.value.trim());
      unlockAudio();
      const r = fail(await api.post("/watch/start", { label: name, mode, region, minutes: 120 }));
      if (r.ok) { st = r; fetched = Date.now(); draw(); }
    });
    draw();
    status();
    shot();
    const timers = [setInterval(tickTime, 1000), setInterval(status, 5000), setInterval(() => { if (!document.hidden) shot(); }, 4000)];
    tool.cleanup = () => { timers.forEach(clearInterval); if (shotUrl) URL.revokeObjectURL(shotUrl); };
  };

  // sounds for alerts (a phone only lets a page play sound after a tap, so the first tap unlocks it)
  let audioCtx = null;
  function unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch { /* no sound on this browser */ }
  }
  function beep() {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    [[0, 784], [0.2, 1046]].forEach(([d, f]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + d);
      g.gain.exponentialRampToValueAtTime(0.3, now + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.18);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(now + d); o.stop(now + d + 0.2);
    });
  }
  async function watchAlert(ev) {
    home.lit("#tileNotify", false);
    if (store.get("notify_sound", true)) beep();
    if (store.get("notify_vibrate", true) && navigator.vibrate) { try { navigator.vibrate([220, 120, 220]); } catch { /* ignore */ } }
    if (!store.get("notify_shot", false)) { toast(ev.title, ev.body); return; }
    const r = await api.req("GET", "/screen?w=900&q=60", undefined, { raw: true, timeout: 9000, quiet: true });
    const img = h("img", { class: "shot", alt: "" });
    if (r instanceof Response && r.ok) img.src = URL.createObjectURL(await r.blob());
    dialog.open({ icon: "bell", tone: "green", title: ev.title, text: ev.body, body: img,
      buttons: [{ label: t("common.ok"), cls: "blue", onclick: () => dialog.close() }],
      onClose: () => { if (img.src) URL.revokeObjectURL(img.src); } });
  }

  // ------------------------------------------------------------------ devices
  TOOLS.webcam = () => {
    const myGen = tool.gen;
    tool.head(t("webcam.title"), t("webcam.sub"));
    let facing = store.get("cam_facing", "back"), size = store.get("cam_size", "hd"), useObs = store.get("cam_obs", false), on = false, appState = null, pcState = null;
    const dot = h("i", { class: "cam-dot" });
    const line = h("b", { text: t("webcam.off") });
    const status = h("div", { class: "tile watch" }, dot, h("div", { class: "tx" }, line));
    const note = h("p", { class: "cap" });
    const btn = h("button", { class: "btn wide blue", type: "button", onclick: () => (on ? stop() : start()) });
    const restart = () => { if (on) start(); };
    const segFacing = segOf([["back", t("webcam.back")], ["front", t("webcam.front")]], facing, (v) => { facing = v; store.set("cam_facing", v); restart(); });
    const segSize = segOf([["hd", "720p"], ["sd", "480p"]], size, (v) => { size = v; store.set("cam_size", v); restart(); });
    const hint = h("p", { class: "cap" });
    const paintHint = () => { hint.textContent = t(useObs ? "webcam.hint" : "webcam.viewer"); };
    const obsRow = lst(li({ icon: "video", tone: "purple", title: t("webcam.obs"), sub: t("webcam.obs_sub"),
      end: sw(useObs, (v) => { useObs = v; store.set("cam_obs", v); paintHint(); }, t("webcam.obs")) }));
    paintHint();
    tool.body(status, seclbl(t("webcam.which")), segFacing, seclbl(t("webcam.quality")), segSize, obsRow, btn,
      hint, h("p", { class: "cap", text: t("webcam.keep") }), note);

    async function start() {
      const r = await api.post("/webcam/start", { obs: useObs });
      if (tool.gen !== myGen) return;
      if (!r.ok) { fail(r); return; }
      note.textContent = r.obs === "missing" ? t("webcam.obs_missing")
        : r.obs === "running" ? t("webcam.obs_running", { port: location.port || "47801" })
        : r.obs === "started" ? t("webcam.obs_started")
        : r.viewer === "opened" || r.viewer === "open" ? t("webcam.viewer_open") : "";
      appState = null;
      on = true;
      location.href = "wifiremote://camera?on=1&facing=" + facing + "&w=" + (size === "hd" ? 1280 : 640);
      paint();
    }
    function stop() {
      on = false;
      location.href = "wifiremote://camera?on=0";
      paint();
    }
    function paint() {
      btn.textContent = t(on ? "webcam.stop" : "webcam.start");
      btn.className = "btn wide " + (on ? "red" : "blue");
      let text = t("webcam.off"), live = false;
      if (appState && appState.error) text = appState.error === "denied" ? t("webcam.denied") : t("webcam.failed", { e: appState.error });
      else if (on && pcState && pcState.live) { text = t("webcam.sending", { fps: num(pcState.fps), size: pcState.size || "" }); live = true; }
      else if (on) text = t("webcam.waiting");
      line.textContent = text;
      dot.classList.toggle("on", live);
    }
    window.wrCam = (s) => {
      if (tool.gen !== myGen || !s) return;
      appState = s;
      if (!s.on) on = false;
      paint();
    };
    const poll = setInterval(async () => {
      const r = await api.get("/webcam/status", { quiet: true });
      if (tool.gen !== myGen || !r.ok) return;
      pcState = r;
      paint();
    }, 1500);
    tool.cleanup = () => {
      clearInterval(poll);
      window.wrCam = null;
      if (on) location.href = "wifiremote://camera?on=0";
    };
    paint();
  };

  TOOLS.devices = async () => {
    const myGen = tool.gen;
    tool.head(t("devices.title"), "…");
    const res = await api.get("/devices");
    if (tool.gen !== myGen) return;
    if (!res.ok) { tool.body(h("p", { class: "empty", text: res.error || t("err.network") })); return; }
    pc.devices = res; pc.network = res.network || pc.network;
    main.header();
    tool.sub(t("devices.count", { n: num(res.devices.length), max: num(res.max) }));
    const me = res.devices.find((d) => d.me);
    const others = res.devices.filter((d) => !d.me);
    const netLabel = res.network && res.network.label;
    const again = () => { if (nav.page === "tool" && tool.name === "devices") tool.render("devices"); };
    const kindOf = (d) => (d.kind === "web" ? t("devices.web") : t("devices.app"));

    function rename() {
      const field = h("input", { class: "field", value: me.name, autocapitalize: "off", autocorrect: "off" });
      dialog.open({ icon: "pencil", tone: "blue", title: t("devices.rename"), body: field,
        buttons: [{ label: t("common.save"), cls: "blue", onclick: async () => {
          const r = fail(await api.post("/devices/rename", { name: field.value }));
          if (r.ok) { store.set("name", field.value.trim()); toast(t("settings.saved")); dialog.close(); again(); }
        } }, { label: t("common.cancel"), cls: "gray", onclick: () => dialog.close() }] });
      setTimeout(() => field.focus(), 60);
    }
    function setPin() {
      const old = h("input", { class: "field pinf", type: "password", placeholder: t("devices.pin_old"), autocomplete: "current-password" });
      const neu = h("input", { class: "field pinf", type: "password", placeholder: t("devices.pin_new"), autocomplete: "new-password" });
      dialog.open({ icon: "key", tone: "blue", title: t("devices.pin"), text: t("devices.pin_help"), body: [me.has_pin ? old : null, neu],
        buttons: [{ label: t("common.save"), cls: "blue", onclick: async () => {
          const r = fail(await api.post("/devices/pin", { pin: neu.value, old_pin: old.value }));
          if (r.ok) { toast(t("settings.saved")); dialog.close(); again(); }
        } }, { label: t("common.cancel"), cls: "gray", onclick: () => dialog.close() }] });
    }
    async function remove(d) {
      if (!(await confirmBox({ title: t("devices.remove_q", { name: d.name }), text: t("devices.remove_t"), yes: t("devices.remove"), danger: true, icon: "trash", tone: "red" }))) return;
      fail(await api.post("/devices/remove", { id: d.id }));
      again();
    }
    function invite() {
      const field = h("input", { class: "field", placeholder: t("devices.invite_ph") });
      const out = h("div", {});
      dialog.open({ icon: "plus", tone: "blue", title: t("devices.invite"), body: [field, out],
        buttons: [{ label: t("common.ok"), cls: "blue", onclick: async () => {
          const r = fail(await api.post("/devices/invite", { name: field.value }));
          if (r.ok) out.replaceChildren(h("div", { class: "big-code", text: r.code }), h("p", { class: "dtext", text: t("devices.invite_code", { name: r.name }) }));
        } }, { label: t("common.close"), cls: "gray", onclick: () => dialog.close() }] });
    }
    async function signout() {
      await api.post("/disconnect", {}, { quiet: true });
      signOut(me && me.has_pin);
    }
    async function unpair() {
      if (!(await confirmBox({ title: t("devices.unpair_q"), text: t("devices.unpair_t"), yes: t("devices.remove"), danger: true, icon: "trash", tone: "red" }))) return;
      await api.post("/unpair", {}, { quiet: true });
      signOut(false);
    }

    tool.body(
      seclbl(t("devices.this")),
      me ? lst(
        li({ icon: /ipad/i.test(me.name) ? "tablet" : "phone", tone: "blue", title: me.name,
          sub: netLabel ? t("devices.now_via", { net: netLabel }) : t("devices.now"), end: icon("pencil"), onclick: rename }),
        li({ icon: "key", tone: "yellow", title: t("devices.pin"), sub: me.has_pin ? t("devices.has_pin") : t("devices.no_pin"), end: chev(), onclick: setPin })) : null,
      others.length ? [seclbl(t("devices.others")), lst(others.map((d) => li({
        icon: /ipad|tab/i.test(d.name) ? "tablet" : "phone", tone: d.connected ? "purple" : "gray", title: d.name,
        sub: [kindOf(d), d.connected ? (d.last_seen && Date.now() / 1000 - d.last_seen < 120 ? t("devices.now") : t("devices.last", { when: ago(d.last_seen) })) : t("devices.signed_out")].filter(Boolean).join(" · "),
        end: h("button", { class: "btn quiet danger-text", type: "button", text: t("devices.remove"), onclick: () => remove(d) }),
      })))] : null,
      h("p", { class: "cap", text: t("devices.max_note", { max: num(res.max) }) }),
      h("div", { class: "grow" }),
      res.devices.length < res.max ? h("button", { class: "btn tint wide", type: "button", onclick: invite }, icon("plus"), t("devices.invite")) : null,
      h("button", { class: "btn gray wide danger-text", type: "button", onclick: signout }, icon("logout"), t("devices.signout")),
      h("button", { class: "btn quiet", type: "button", onclick: unpair, text: t("devices.unpair") }));
  };

  function signOut(canUsePin) {
    api.token = null;
    store.del("token");
    forgetHandoff();
    dialog.close();
    clearInterval(main.timer);
    if (canUsePin) { $("#pinName").value = store.get("name") || ""; show("screen-pin"); } else { show("screen-pair"); pairing.findPc(); }
  }

  // ------------------------------------------------------------------ settings
  TOOLS.settings = async () => {
    const myGen = tool.gen;
    tool.head(t("settings.title"), pc.name);
    const speed = h("input", { class: "range blue", type: "range", min: "0.6", max: "3.5", step: "0.1", value: String(settings.speed()), dir: "ltr", "aria-label": t("settings.speed") });
    rangeFill(speed);
    speed.addEventListener("input", () => { store.set("speed", Number(speed.value)); rangeFill(speed); speedTile.draw(); });
    const confirmSw = sw(pc.confirmMode === "always", async (v) => {
      const r = fail(await api.post("/config", { confirm_mode: v ? "always" : "smart" }));
      if (r.ok) { pc.confirmMode = v ? "always" : "smart"; $("#askConfirm").checked = v; } else confirmSw.checked = !v;
    }, t("settings.confirm"));
    const shellSeg = segOf([["cmd", "CMD"], ["powershell", "PowerShell"]], store.get("shell", "cmd"), async (v) => {
      store.set("shell", v);
      fail(await api.post("/config", { default_shell: v }));
    });
    const provRow = li({ icon: "spark", tone: "grad", title: t("settings.provider"), sub: "…", end: chev(), onclick: () => tool.open("ai") });
    const keyRow = li({ icon: "key", tone: "", title: t("settings.key"), sub: "…", end: chev(), onclick: () => tool.open("ai") });
    let remoteRow = null;
    const remoteSw = sw(false, async (v) => {
      remoteSw.disabled = true;
      const r = fail(await api.post("/config", { remote_access: v }, { timeout: 20000 }));
      remoteSw.disabled = false;
      if (!r.ok) remoteSw.checked = !v;
      $("small", remoteRow).textContent = remoteSw.checked ? t("settings.remote_on") : t("settings.remote_sub");
    }, t("settings.remote"));
    remoteRow = li({ icon: "globe", tone: "teal", title: t("settings.remote"), sub: t("settings.remote_sub"), end: remoteSw });
    tool.body(
      h("div", { class: "setrow" }, h("span", { text: t("settings.lang") }), segOf([["ar", "عربي"], ["en", "English"]], lang, (v) => setLang(v))),
      h("div", { class: "setrow" }, h("span", { text: t("settings.theme") }),
        segOf([["dark", t("theme.dark")], ["light", t("theme.light")], ["auto", t("theme.auto")]], store.get("theme", "dark"), (v) => { store.set("theme", v); applyTheme(); })),
      seclbl(t("settings.mouse")),
      lst(li({ icon: "mouse", tone: "blue", title: t("settings.speed"), end: speed }),
        li({ icon: "scroll", tone: "", title: t("settings.natural"), end: sw(settings.natural(), (v) => store.set("natural", v), t("settings.natural")) })),
      seclbl(t("settings.assistant")),
      lst(provRow, keyRow,
        li({ icon: "check", tone: "blue", title: t("settings.confirm"), end: confirmSw }),
        li({ icon: "terminal", tone: "", title: t("settings.shell"), end: shellSeg }),
        li({ icon: "trash", tone: "red", title: t("settings.clear_memory"), onclick: async () => {
          const r = fail(await api.post("/agent/memory/clear"));
          if (r.ok) toast(t("settings.memory_cleared"));
        } })),
      seclbl(t("settings.connection")),
      lst(remoteRow,
        IN_APP ? li({ icon: "devices", tone: "blue", title: t("settings.change_pc"), sub: t("settings.change_pc_sub"), end: chev(), onclick: changePc }) : null,
        li({ icon: "help", tone: "blue", title: t("settings.help"), sub: t("settings.help_sub"), end: chev(), onclick: () => tool.open("help") })),
      h("p", { class: "cap center", text: t("settings.version", { v: num(pc.version || "4.0") }) }));
    const cfg = await api.get("/config");
    if (tool.gen !== myGen || !cfg.ok) return;
    applyConfig(cfg);
    const s = cfg.settings || {};
    const eff = cfg.ai_effective || {};
    $("small", provRow).textContent = pc.ai || (s.ai && s.ai.provider && s.ai.provider !== "none") ? (pc.aiLabel || eff.provider) : t("settings.no_ai");
    $("small", keyRow).textContent = eff.has_key ? t("settings.key_ok") : t("settings.key_none");
    confirmSw.checked = pc.confirmMode === "always";
    segSet(shellSeg, s.default_shell || "cmd");
    remoteSw.checked = !!s.remote_access;
    $("small", remoteRow).textContent = remoteSw.checked ? t("settings.remote_on") : t("settings.remote_sub");
  };

  TOOLS.ai = async () => {
    const myGen = tool.gen;
    tool.head(t("ai.title"), "");
    const cfg = await api.get("/config");
    if (tool.gen !== myGen) return;
    if (!cfg.ok) { tool.body(h("p", { class: "empty", text: cfg.error || t("err.network") })); return; }
    applyConfig(cfg);
    const s = cfg.settings || {};
    const ai = s.ai || {};
    let provider = ai.provider || "none";
    const state = cfg.providers_state || {};
    const providers = cfg.providers || [];
    const select = h("select", { class: "field" }, providers.map((p) => h("option", { value: p.id, text: p.label, selected: p.id === provider || null })));
    const key = h("input", { class: "field", type: "password", autocomplete: "off", placeholder: t("ai.key_ph") });
    const keyNote = h("p", { class: "cap" });
    const model = h("input", { class: "field ltr", autocapitalize: "off", autocorrect: "off", spellcheck: "false", list: "modelList" });
    const modelList = h("datalist", { id: "modelList" });
    const base = h("input", { class: "field ltr", autocapitalize: "off", autocorrect: "off", spellcheck: "false" });
    const result = h("div", {});
    let effort = ai.effort || "medium";
    const effortSeg = segOf([["low", t("effort.low")], ["medium", t("effort.medium")], ["high", t("effort.high")]], effort, (v) => { effort = v; });
    const fallback = sw(ai.fallback !== false, () => {}, t("ai.fallback"));
    const listBtn = h("button", { class: "btn gray", type: "button", text: t("ai.list"), onclick: async () => {
      const r = await api.post("/ai/models", { provider, base_url: base.value, api_key: key.value, model: model.value }, { timeout: 30000 });
      const names = [...new Set([...(r.models || []), ...(r.saved || [])])];
      modelList.replaceChildren(...names.map((n) => h("option", { value: n })));
      if (!names.length) toast(r.error || t("ai.no_models"), "", true); else { model.focus(); toast(num(names.length) + " ✓"); }
    } });
    const aiRows = [
      h("label", { class: "lbl2", text: t("ai.key") }), key, keyNote,
      h("label", { class: "lbl2", text: t("ai.model") }), h("div", { class: "form-pair" }, model, listBtn), modelList,
      h("label", { class: "lbl2", text: t("ai.base") }), base,
      h("div", { class: "lbl2", text: t("ai.effort") }), effortSeg,
      lst(li({ icon: "restart", tone: "", title: t("ai.fallback"), sub: t("ai.fallback_sub"), end: fallback, cls: "wrap" })),
    ];
    const fill = () => {
      const st = state[provider] || {};
      const preset = providers.find((p) => p.id === provider) || {};
      model.value = st.model || (provider === ai.provider ? ai.model : "") || preset.model || "";
      base.value = st.base_url || (provider === ai.provider ? ai.base_url : "") || preset.base_url || "";
      keyNote.textContent = st.has_key ? t("ai.key_saved", { hint: st.key_hint || "••••" }) : "";
      keyNote.hidden = !st.has_key;
      key.value = "";
      for (const el of aiRows) el.hidden = provider === "none";
    };
    select.addEventListener("change", () => { provider = select.value; fill(); });
    const saveBtn = h("button", { class: "btn blue wide", type: "button", text: t("ai.save_test"), onclick: async () => {
      saveBtn.disabled = true; saveBtn.textContent = t("ai.testing");
      const payload = { ai: { provider, effort, fallback: fallback.checked } };
      if (provider !== "none") { payload.ai.model = model.value.trim(); payload.ai.base_url = base.value.trim(); if (key.value.trim()) payload.ai.api_key = key.value.trim(); }
      const r = await api.post("/config", payload);
      let note;
      if (!r.ok) note = h("div", { class: "note danger", text: r.error || t("err.network") });
      else if (provider === "none") note = h("div", { class: "note ok", text: t("settings.saved") });
      else {
        const test = await api.post("/ai/test", {}, { timeout: 130000 });
        note = test.ok ? h("div", { class: "note ok", text: "✓ " + (test.message || t("settings.saved")) })
          : h("div", { class: "note danger" }, h("b", { text: (test.ai_error && test.ai_error.title) || "" }), h("div", { text: test.error || "" }),
            test.ai_error ? h("div", { text: test.ai_error.hint || "" }) : null);
      }
      if (tool.gen !== myGen) return;
      result.replaceChildren(note);
      saveBtn.disabled = false; saveBtn.textContent = t("ai.save_test");
      const again = await api.get("/config", { quiet: true });
      if (again.ok && tool.gen === myGen) {
        applyConfig(again);
        Object.assign(state, again.providers_state || {});
        const now = state[provider] || {};
        keyNote.textContent = now.has_key ? t("ai.key_saved", { hint: now.key_hint || "••••" }) : "";
        keyNote.hidden = !now.has_key;
        key.value = "";
      }
    } });
    fill();
    tool.body(h("label", { class: "lbl2", text: t("ai.provider") }), select, aiRows,
      h("p", { class: "cap", text: t("ai.key_local") }), saveBtn, result);
  };

  // ------------------------------------------------------------------ help (how it works)
  const HELP = {
    ar: [
      ["كيف يعمل", ["برنامج صغير يشتغل على الكمبيوتر ويستقبل أوامرك من الجوال عبر الشبكة المحلية: حركة الماوس، الكتابة، صورة الشاشة، وطلبات المساعد.",
        "كل شي يصير بين جهازك والكمبيوتر مباشرة. ما فيه خادم وسيط ولا حساب ولا خدمة سحابية، وهذي الصفحة نفسها يقدمها برنامج الكمبيوتر."]],
      ["الاتصال", ["أسهل طريقة: امسح رمز QR اللي في الكمبيوتر بكاميرا الجوال. الرابط يشتغل مرة وحدة، ويتغير بعد ما يُستخدم أو بعد ساعة.",
        "أو اكتب رقم الاقتران (ست خانات). وإذا طلعت من الجلسة وعندك رمز PIN، ترجع فيه بدون رقم جديد."]],
      ["بدون واي فاي: نقطة الاتصال", ["شغّل نقطة الاتصال في الجوال واربط الكمبيوتر فيها، ثم امسح الرمز. الكمبيوتر يعرض عنوانه على هذي الشبكة بنفسه.",
        "أو شغّل «نقطة الاتصال المحمولة» في ويندوز (الإعدادات ثم الشبكة والإنترنت) واربط الجوال فيها.",
        "ويشتغل كمان عبر كابل USB مع مشاركة الإنترنت من الجوال. الإنترنت مو مطلوب في كل هذي الحالات."]],
      ["الآيفون والآيباد", ["افتح الرابط في سفاري، ثم مشاركة ثم «إضافة إلى الشاشة الرئيسية». يفتح الريموت من الأيقونة كأنه تطبيق، ويبقى مقترن."]],
      ["نبهني", ["يراقب الكمبيوتر الشاشة أو منطقة منها، وينبهك لما توقف عن التغيير (نهاية تنزيل مثلا) أو أول ما تتغير. التنبيه يوصل والريموت مفتوح على الجوال."]],
      ["الأمان", ["الاقتران يحتاج رمز ظاهر على شاشة الكمبيوتر، يعني يحتاج أحد قدام الكمبيوتر.",
        "كل جهاز ياخذ مفتاح جلسة خاص فيه، وتقدر تشيله أي وقت من «الأجهزة».",
        "الأوامر اللي ممكن تضر (PowerShell، التثبيت، الحذف) ما تنفذ إلا بعد موافقتك."]],
      ["إذا ما اتصل", ["تأكد إن نافذة البرنامج مفتوحة في الكمبيوتر وإن الجهازين على نفس الشبكة.",
        "شغّل allow_firewall.bat مرة وحدة ووافق على الصلاحية، يسمح للجوال يوصل عبر جدار حماية ويندوز، خصوصا على نقطة الاتصال.",
        "بعض شبكات المقاهي والفنادق تمنع الأجهزة تشوف بعض؛ استخدم نقطة الاتصال بدالها."]],
    ],
    en: [
      ["How it works", ["A small program on the PC takes orders from your phone over the local network: mouse movement, typing, the screen picture and assistant requests.",
        "Everything goes straight between your two devices. There is no relay server, no account and no cloud service; even this page is served by the PC program."]],
      ["Connecting", ["The easy way: scan the QR code on the PC with the phone camera. The link works once and changes after use or after an hour.",
        "Or type the six-digit pairing number. If you sign out and have a PIN, you can come back with it instead of a new number."]],
      ["No Wi-Fi? Use a hotspot", ["Turn on the phone's hotspot, join it from the PC, then scan the code. The PC shows its address on that network by itself.",
        "Or turn on “Mobile hotspot” in Windows (Settings, then Network & internet) and join it from the phone.",
        "USB tethering from the phone works too. None of these needs a working internet connection."]],
      ["iPhone and iPad", ["Open the link in Safari, then Share and “Add to Home Screen”. The remote opens from the icon like an app and stays paired."]],
      ["Alert me", ["The PC watches the screen, or part of it, and tells you when it stops changing (the end of a download, say) or as soon as it changes. The alert arrives while the remote is open on the phone."]],
      ["Safety", ["Pairing needs a code shown on the PC screen, so someone has to be at the PC.",
        "Each device gets its own session key and can be removed at any time from Devices.",
        "Commands that could do harm (PowerShell, installs, deleting) only run after you say yes."]],
      ["If it won't connect", ["Make sure the program window is open on the PC and both devices are on the same network.",
        "Run allow_firewall.bat once and accept the prompt: it lets the phone through Windows Firewall, which matters most on hotspots.",
        "Some café and hotel networks stop devices from seeing each other; use a hotspot there."]],
    ],
  };
  TOOLS.help = () => {
    tool.head(t("help.title"), "");
    tool.body(HELP[lang].map(([title, paras]) => h("section", { class: "tile help" }, h("h3", { text: title }), paras.map((p) => h("p", { text: p })))));
  };

  // ------------------------------------------------------------------ alerts from the PC (task finished …)
  async function eventsLoop() {
    let boot = "", since = 0;
    for (;;) {
      if (!api.token || document.hidden || $("#screen-main").hidden) { await sleep(2500); continue; }
      const r = await api.get(`/events?since=${since}&wait=25&boot=${encodeURIComponent(boot)}`, { timeout: 35000, quiet: true });
      if (!r.ok) { await sleep(3000); continue; }
      if (r.boot !== boot) { boot = r.boot; since = r.last || 0; continue; }
      for (const ev of r.events || []) {
        if (String(ev.kind || "").startsWith("watch_")) watchAlert(ev); else toast(ev.title, ev.body);
      }
      since = r.last || since;
    }
  }

  /** Back to the app's own page that finds the PC: v2.1 through its bridge, v2.2 and v3 through a link they catch. */
  function changePc() {
    if (window.WRApp) window.WRApp.home();
    else location.href = "wifiremote://list";
  }

  // ------------------------------------------------------------------ start
  async function boot() {
    $("#tileCam").hidden = !APP_CAM;
    if (APP_V3) {  // v2.2 and v3: the scan tile opens the app's own camera
      $("#btnHowScan small").dataset.t = "pair.scan_sub_app";
      const end = $("#btnHowScan .end");
      end.dataset.icon = "chev";
      end.classList.add("flip");
    } else if (IN_APP) {  // v2.1 found the PC already: the number is all that's left
      $("#btnHowScan").hidden = true;
      $("#screen-pair .or").hidden = true;
      $('[data-t="pair.step2"]').dataset.t = "pair.step2_app";
      $('[data-t="pair.step2_sub"]').dataset.t = "pair.step2_app_sub";
    }
    applyTheme();
    fitViewport();
    paintIcons();
    keyboard.init();
    padMain = makePad($("#pad"));
    makePad($("#pad2"));
    screenView.init();
    ask.init();
    vol.init();
    speedTile.init();
    initPower();
    applyLang();

    for (const b of $$("[data-cmd]")) bindKey(b, () => input.send(b.dataset.cmd));
    for (const b of $$("[data-go]")) b.addEventListener("click", () => nav.go(b.dataset.go));
    for (const b of $$("[data-tool]")) b.addEventListener("click", () => tool.open(b.dataset.tool));
    for (const b of $$("[data-back]")) b.addEventListener("click", () => nav.back());
    for (const b of $$("[data-lang-toggle]")) b.addEventListener("click", () => { setLang(lang === "ar" ? "en" : "ar"); pairing.otp(); });
    for (const el of $$("[data-dialog-close]")) el.addEventListener("click", () => dialog.close());
    $("#btnSettings").addEventListener("click", () => tool.open("settings"));
    $("#btnNet").addEventListener("click", () => main.refresh());
    $("#btnHomeMic").addEventListener("click", () => { nav.go("ask"); ask.voice(); });
    $("#btnLeft").addEventListener("click", () => { if (hold.on) hold.release(); else input.send("mouse.click", { button: "left" }); });
    $("#btnRight").addEventListener("click", () => input.send("mouse.click", { button: "right" }));
    $("#btnHold").addEventListener("click", () => hold.toggle());
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!$("#dialog").hidden) dialog.close();
      else if (!$("#screen-main").hidden && nav.page !== "home") nav.back();
    });
    document.addEventListener("pointerdown", unlockAudio, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { game.releaseAll(); return; }
      if ($("#screen-main").hidden) return;
      if (nav.page === "screen") screenView.start();
      main.refresh();
      prepareInstall();
    });
    $("#btnStart").addEventListener("click", () => main.enter());
    $("#btnHavePin").addEventListener("click", () => { $("#pinName").value = store.get("name") || ""; show("screen-pin"); });
    $("#btnUseCode").addEventListener("click", () => { show("screen-pair"); pairing.findPc(); });
    $("#btnHowScan").addEventListener("click", () => {
      if (APP_V3) { location.href = "wifiremote://scan"; return; }  // the app's own camera (v2.2, v3)
      dialog.open({ icon: "camera", tone: "blue", title: t("pair.scan_title"), text: t("pair.scan_help"),
        buttons: [{ label: t("common.ok"), cls: "blue", onclick: () => dialog.close() }] });
    });
    $("#btnPinEye").addEventListener("click", () => {
      const f = $("#pinValue");
      f.type = f.type === "password" ? "text" : "password";
      setIcon($("#btnPinEye"), f.type === "password" ? "eye" : "close");
    });

    const codeInput = $("#codeInput");
    $("#codeForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = asciiDigits(codeInput.value);
      if (code.length !== 6) { pairing.error(t("pair.bad_code")); codeInput.focus(); return; }
      pairing.withCode(code);
    });
    codeInput.addEventListener("input", () => {
      const v = asciiDigits(codeInput.value).slice(0, 6);
      if (codeInput.value !== v) codeInput.value = v;
      pairing.otp();
      if (v.length === 6) pairing.withCode(v);
    });
    codeInput.addEventListener("focus", () => pairing.otp());
    codeInput.addEventListener("blur", () => pairing.otp());
    $("#pinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await api.post("/reconnect", { name: $("#pinName").value, pin: $("#pinValue").value, device_id: store.get("device_id") || "" });
      const err = $("#pinError");
      if (!res.ok) { err.textContent = res.error || t("err.network"); err.hidden = false; return; }
      err.hidden = true;
      $("#pinValue").value = "";
      api.token = res.token; store.set("token", res.token); store.set("device_id", res.device_id); store.set("name", res.name);
      main.enter();
    });
    api.onLost = () => {
      if (!api.token) return;
      api.token = null; store.del("token");
      forgetHandoff();
      clearInterval(main.timer);
      toast(t("err.session"), "", true);
      show("screen-pair");
      pairing.findPc();
    };

    // what brought us here: a QR link (/p/<secret>), a Home Screen handoff (?h=), or a normal visit
    const link = location.pathname.startsWith("/p/") ? decodeURIComponent(location.pathname.slice(3)) : "";
    const handoff = new URLSearchParams(location.search).get("h") || "";

    if (api.token) {
      const check = await api.get("/devices", { quiet: true });
      if (check.ok || check.network) {  // not reachable right now: show the remote anyway, it reconnects by itself
        if (check.ok && (link || handoff)) history.replaceState(null, "", "/");
        main.enter();
        eventsLoop();
        return;
      }
      api.token = null; store.del("token");
    }
    eventsLoop();
    if (handoff && STANDALONE) {
      const res = await api.post("/web/claim", { code: handoff });
      history.replaceState(null, "", "/");
      if (res.ok) {
        api.token = res.token; store.set("token", res.token); store.set("device_id", res.device_id); store.set("name", res.name);
        pc.name = res.pc_name || pc.name;
        return main.enter();
      }
    }
    if (handoff) history.replaceState(null, "", "/");
    show("screen-pair");
    pairing.findPc();
    pairing.otp();
    if (link) {
      $("#codeSubmit").textContent = t("pair.linking");
      const ok = await pairing.withCode(link);
      if (!ok) history.replaceState(null, "", "/");
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
