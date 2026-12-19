<img src="server/web/icons/logo.svg" width="72" alt="Wi-Fi Remote logo">

# Wi-Fi Remote

Control your Windows PC from your phone. You get a touchpad, a keyboard, a live view of the screen, media and power keys, and an assistant you can simply ask to open a folder, start a program or run a command. You can also send files between the phone and the PC, play PC games with a game pad on the phone, and have the phone tell you when a download on the PC has finished.

It works on iPhone, iPad and Android. The phone and the PC only need to be on the same network, and that can be your home Wi-Fi or your phone's hotspot. No internet needed.

## What you need

- A Windows 10 or 11 PC
- An iPhone, iPad or Android phone

That's it. If the PC doesn't have Python, start_pc_remote.bat downloads the official portable Python the first time (about 15 MB) into a runtime folder next to it. Nothing gets installed in Windows, and deleting that folder removes it.

## Getting started

1. Run start_pc_remote.bat on the PC. The first time, Windows asks for permission to add a firewall rule so your phone can reach the PC. Say yes.
2. A QR code and a 6 digit pairing code show up in the window, and the pairing page opens in your browser.
3. Point your phone camera at the QR code and tap the link. That's all, the phone is paired.

On iPhone, tap Share and then Add to Home Screen. You get a Remote icon that opens like a normal app and stays paired.

On Android, install WifiRemote-v2.apk: it finds the PC by itself, and you scan the QR code with the app's own camera or type the 6 digit code. You can also add the page from Chrome the same way.

If the camera can't read the code, open the address shown in the window in your phone's browser (something like http://192.168.1.23:47801) and type the 6 digit code.

## Without Wi-Fi

Turn on the hotspot on your phone and connect the PC to it like any other Wi-Fi network. The window notices the new network and shows a new QR code for it. Scan it with the same phone.

It also works the other way round: turn on Mobile hotspot in the Windows settings and connect your phone to the PC. On Android you can also plug the phone in with a USB cable and turn on USB tethering.

If the PC is on more than one network, the pairing page lists them all. Pick the one your phone is on.

To use the remote away from home over mobile data, see [TAILSCALE.md](TAILSCALE.md).

## What's in the app

The home page works like the control centre on a phone. Big tiles open the screen, the touchpad, typing and the terminal, and play or pause music and videos. Slide the two tall tiles up or down to set the PC volume and the mouse speed. Lock, sleep, restart and shut down sit at the bottom. Restart and shut down can wait 10 minutes or an hour, and you can still cancel them.

- Screen: the PC screen, live. Tap to click, hold for a right click, and pinch or use the slider to zoom. When you zoom in, the PC sends that part at its real pixels, so small text stays sharp. The square button at the top makes the screen fill the whole phone: the buttons float over it, nearly clear, and the eye button hides them. Turn the phone on its side for the biggest picture, and press Back to leave full screen.
- Files: browse the PC's folders, download a file to the phone, open it on the PC, or send a photo or any file from the phone to the PC.
- Play: a game pad for PC games. The left stick is WASD or the arrow keys, the right stick moves the mouse, and A, B, X, Y, L and R are keys you can change. There's also a mouse and keyboard layout, and a mode where the assistant plays.
- Alert me: the PC watches the whole screen, or an area you draw on it, and tells the phone when it stops changing (a download finishing) or as soon as it changes.
- Phone camera (Android app): the phone's back or front camera shows on the PC in a window you can share in a meeting.

## Phone camera

What it needs:

- The Android app, WifiRemote-v2.apk (version 2.3 or newer). It asks for camera access the first time.
- The phone and the PC on the same network, or connected through Tailscale (see [TAILSCALE.md](TAILSCALE.md)).
- OBS Studio (free, from obsproject.com) is not needed. It's only for when you want Zoom, Teams or Meet to list the phone as a camera, "OBS Virtual Camera". Turn on "Virtual camera through OBS" on the camera page: the PC opens OBS by itself, minimized, in a scene collection of its own, and puts yours back when OBS closes.

On the home page, tap Phone camera, then Start the camera. Put the phone on a stand sideways for a wide picture.

## How it works

The PC program is written in Python and only uses what comes with Python and Windows, so there's nothing to pip install. It listens on port 47801 on your local network and serves the remote page to the phone itself, which is why the iPhone doesn't need an app from the App Store. The Android app finds the PC on its own through port 47800.

The phone talks to the PC directly. Nothing goes through a server in between. The only times the PC goes online are to download Python the first time if it has to, and to reach your AI provider if you set one up.

The QR code carries the PC's address and a key that only works once. After it's used, or after an hour, the window shows a new one. Each phone gets its own session key, and the PC only keeps a fingerprint of it. You can pair up to 4 devices and remove any of them from Devices in the app.

The program reads the Windows network adapters, so it knows which one is Wi-Fi, which one is a phone hotspot (iPhone hotspots use 172.20.10.x) and which ones are only VPN or WSL adapters it should ignore. That's how it picks the right address for the QR code.

To keep it safe:

- Pairing needs the code on the PC screen, so someone has to be at the PC.
- After too many wrong codes, the 6 digit code stops working for a while. The QR code keeps working.
- The pairing page only opens on the PC itself.
- Anything that could do damage, like PowerShell commands, installs or deleting files, waits for your OK first.
- Your AI keys stay on the PC and are never sent to the phone.

Settings and paired devices are saved in the WifiRemote folder inside AppData\Roaming.

## The assistant

The assistant handles simple things on its own, like "open downloads", "open chrome", "volume down" or "cmd: ipconfig".

For anything more than that, pick an AI provider in the app settings and add your API key. You can use OpenAI, Gemini, DeepSeek, Mistral, Groq or OpenRouter, or Ollama and LM Studio if you'd rather keep everything local. With a key it can also work on the screen for you, clicking and typing until the job is done. The key stays on your PC and is never sent to the phone.

## If it doesn't connect

- Make sure the program window is still open and both devices are on the same network.
- Run allow_firewall.bat once as administrator. Hotspots need this the most, because Windows treats them as public networks.
- Hotel and cafe Wi-Fi often stops devices from seeing each other. Use your phone's hotspot instead.
- Turn off any VPN on the phone or the PC while you use it.
- If the iPhone Home Screen icon asks for a code, type the one in the PC window, or scan the QR code again and add the icon again.

## Notes

- WifiRemote-v2.apk is the Android app. Version 2.3 puts v2 and v3 in one app, with the same design and features as the iPhone page, and adds the phone camera. It finds the PC by itself, scans the QR code with its own camera, keeps the phone paired when the PC's address changes, saves files from the PC in Downloads, and sends alerts as notifications while it's closed. In full screen it hides the phone's bars, turns to landscape for a wide PC screen and keeps the screen on. It installs as an update over v2 and stays paired. If you installed the first copy of 2.3, which had a different signature, uninstall that one once, then install this one. If you have v3, install this one, pair it once, then uninstall v3. Its source is in the android folder.
- Alerts reach the phone while the remote is open on it. A page in the browser can't wake the phone the way an installed app can, and the Android app also sends them as notifications while it's closed.
- There's no App Store app. The page you add to the Home Screen does the same job.

## Files

- start_pc_remote.bat starts the PC side
- open_pairing_page.bat opens the pairing page with the QR code and the code in large digits
- allow_firewall.bat opens the firewall ports if needed
- WifiRemote-v2.apk is the Android app, version 2.3 (android has its source)
- TAILSCALE.md explains how to use the remote from anywhere over mobile data
- server holds the PC program, and server/web has the remote page and the pairing page

To run the tests: python -m unittest discover -s server/tests -t server

To build WifiRemote-v2.apk, run android/build.sh on Linux (what it needs is at the top of the file).

## License

MIT. The fonts are Almarai and IBM Plex Mono, under the SIL Open Font License (server/web/fonts/OFL.txt). The Android app also includes jsQR for reading QR codes, under the Apache License 2.0 (android/assets/connect/jsQR-LICENSE.txt).


# بالعربي

برنامج يخليك تتحكم بكمبيوترك من جوالك. تقدر تحرك الماوس وتكتب وتشوف الشاشة مباشرة، وتتحكم بالصوت والتشغيل، وتطلب من المساعد يفتح لك ملف أو برنامج أو ينفذ أمر بدون ما تقوم من مكانك. وكمان تنقل ملفات بين الجوال والكمبيوتر، وتلعب ألعاب الكمبيوتر بيد تحكم في الجوال، والجوال ينبهك لما يخلص تنزيل على الكمبيوتر.

يشتغل على الآيفون والآيباد والأندرويد. المهم يكون الجوال والكمبيوتر على نفس الشبكة، سواء واي فاي البيت أو نقطة الاتصال حقت جوالك، وما يحتاج إنترنت.

## المطلوب

- كمبيوتر ويندوز 10 أو 11
- آيفون أو آيباد أو جوال أندرويد

بس كذا. لو ما فيه بايثون على الكمبيوتر، start_pc_remote.bat ينزل نسخة بايثون الرسمية المحمولة أول مرة (تقريبا 15 ميجا) في مجلد runtime جنبه. ما يثبت شي في ويندوز، ولو حذفت المجلد تروح.

## طريقة التشغيل

1. شغل start_pc_remote.bat على الكمبيوتر. أول مرة بيطلب منك ويندوز إذن يضيف قاعدة في جدار الحماية عشان جوالك يوصل للكمبيوتر، وافق.
2. بيطلع لك في النافذة رمز QR ورقم اقتران من 6 أرقام، وتنفتح صفحة الاقتران في المتصفح.
3. افتح كاميرا الجوال ووجهها على رمز QR واضغط الرابط. خلاص، انربط الجوال.

في الآيفون اضغط زر المشاركة وبعدين إضافة إلى الشاشة الرئيسية. بتطلع لك أيقونة Remote تفتح زي أي تطبيق وتبقى مربوطة.

في الأندرويد ثبّت WifiRemote-v2.apk: يلقى الكمبيوتر بنفسه، وبعدها تمسح رمز QR بكاميرا التطبيق أو تكتب رقم الاقتران. وتقدر بعد تضيف الصفحة من كروم بنفس الطريقة.

لو الكاميرا ما قرت الرمز، افتح العنوان اللي في النافذة من متصفح الجوال (زي http://192.168.1.23:47801) واكتب رقم الاقتران.

## بدون واي فاي

شغل نقطة الاتصال في جوالك واربط فيها الكمبيوتر زي أي شبكة واي فاي. النافذة بتلاحظ الشبكة الجديدة وتعرض رمز QR جديد لها، امسحه بنفس الجوال.

وتقدر تسويها بالعكس: شغل نقطة الاتصال المحمولة من إعدادات ويندوز واربط فيها جوالك. وفي الأندرويد تقدر كمان توصل الجوال بالكمبيوتر بكيبل USB وتشغل مشاركة الإنترنت عبر USB.

لو الكمبيوتر على أكثر من شبكة، صفحة الاقتران بتعرضها كلها، اختر الشبكة اللي عليها جوالك.

ولو تبي الريموت برا البيت ببيانات الجوال، شوف [TAILSCALE.md](TAILSCALE.md).

## وش في التطبيق

الصفحة الرئيسية زي مركز التحكم في الجوال. مربعات كبيرة تفتح الشاشة ولوحة اللمس والكتابة والطرفية، وتشغل أو توقف الأغاني والفيديو. والمربعين الطوال تسحبهم لفوق أو تحت عشان تغير صوت الكمبيوتر وسرعة الماوس. تحت فيه القفل والسكون وإعادة التشغيل والإيقاف، وإعادة التشغيل والإيقاف تقدر تخليها بعد 10 دقائق أو بعد ساعة، وتقدر تلغيها.

- الشاشة: شاشة الكمبيوتر مباشرة. تضغط عشان تنقر، وتطول الضغط للزر اليمين، وتكبر بإصبعين أو بالشريط. ولما تكبر، الكمبيوتر يرسل الجزء اللي تشوفه بدقته الأصلية، فالكتابة الصغيرة تبان واضحة. والزر المربع فوق يخلي الشاشة تعبي الجوال كله: الأزرار تطلع فوقها شفافة، وزر العين يخفيها. لف الجوال على جنبه عشان تطلع أكبر، وزر الرجوع يطلعك من ملء الشاشة.
- الملفات: تتصفح مجلدات الكمبيوتر، وتنزل أي ملف على الجوال، أو تفتحه على الكمبيوتر، أو ترسل صورة أو أي ملف من الجوال للكمبيوتر.
- لعب: يد تحكم لألعاب الكمبيوتر. العصا اليسار WASD أو الأسهم، والعصا اليمين تحرك الماوس، وأزرار A و B و X و Y و L و R مفاتيح تقدر تغيرها. وفيه كمان ترتيب ماوس وكيبورد، ووضع يلعب فيه المساعد.
- نبهني: الكمبيوتر يراقب الشاشة كاملة أو منطقة ترسمها عليها، وينبه الجوال لما توقف عن التغيير (زي نهاية تنزيل) أو أول ما تتغير.
- كاميرا الجوال (تطبيق الأندرويد): كاميرا الجوال الخلفية أو الأمامية تنعرض على الكمبيوتر في نافذة تقدر تشاركها في الاجتماع.

## كاميرا الجوال

المطلوب:

- تطبيق الأندرويد WifiRemote-v2.apk (نسخة 2.3 أو أحدث)، ويطلب إذن الكاميرا أول مرة.
- الجوال والكمبيوتر على نفس الشبكة، أو متصلين عن طريق Tailscale (شوف [TAILSCALE.md](TAILSCALE.md)).
- OBS Studio (مجاني من obsproject.com) مو ضروري. تحتاجه بس لو تبي Zoom أو Teams أو Meet يختارون الجوال ككاميرا باسم «OBS Virtual Camera». شغّل «كاميرا افتراضية عبر OBS» في صفحة الكاميرا، والكمبيوتر يفتح OBS بنفسه مصغّر في مجموعة مشاهد خاصة فيه، ويرجّع مشاهدك لما تقفل OBS.

من الصفحة الرئيسية اضغط «كاميرا الجوال» وبعدها «شغّل الكاميرا». وحط الجوال على حامل بالعرض عشان تطلع الصورة عريضة.

## كيف يشتغل

برنامج الكمبيوتر مكتوب ببايثون ويعتمد بس على اللي يجي مع بايثون وويندوز، فما تحتاج تثبت أي مكتبة. يفتح المنفذ 47801 على الشبكة المحلية ويعطي الجوال صفحة الريموت بنفسه، عشان كذا الآيفون ما يحتاج تطبيق من المتجر. وتطبيق الأندرويد يلقى الكمبيوتر بروحه عن طريق المنفذ 47800.

الجوال يكلم الكمبيوتر على طول، وما فيه أي سيرفر بالنص. الكمبيوتر ما يطلع على الإنترنت إلا لو احتاج ينزل بايثون أول مرة، أو يكلم مزود الذكاء الاصطناعي لو أضفت مفتاحه.

رمز QR فيه عنوان الكمبيوتر ومفتاح يشتغل مرة وحدة، وبعد ما ينستخدم أو بعد ساعة تعرض النافذة رمز جديد. كل جوال ياخذ مفتاح جلسة خاص فيه، والكمبيوتر يحفظ بصمته بس. تقدر تربط لين 4 أجهزة وتشيل أي واحد منها من صفحة الأجهزة في التطبيق.

البرنامج يقرأ كروت الشبكة في ويندوز، ويعرف أي وحدة واي فاي وأي وحدة نقطة اتصال جوال (نقطة اتصال الآيفون تكون 172.20.10.x) وأي وحدة مجرد VPN أو WSL يتجاهلها. وكذا يختار العنوان الصح لرمز QR.

وعشان الأمان:

- الاقتران يحتاج الرمز اللي على شاشة الكمبيوتر، يعني لازم أحد يكون عند الكمبيوتر.
- لو تكررت الأرقام الغلط، يوقف رقم الاقتران فترة، ورمز QR يظل شغال.
- صفحة الاقتران ما تنفتح إلا من الكمبيوتر نفسه.
- الأوامر الحساسة زي أوامر PowerShell والتثبيت وحذف الملفات ما تتنفذ إلا بعد موافقتك.
- مفاتيح الذكاء الاصطناعي تبقى في كمبيوترك وما تنرسل للجوال.

الإعدادات والأجهزة المربوطة تنحفظ في مجلد WifiRemote داخل AppData\Roaming.

## المساعد

المساعد يفهم الأوامر البسيطة بروحه، زي "افتح التنزيلات" و"افتح كروم" و"اخفض الصوت" و"cmd: ipconfig".

لأي شي أكبر من كذا اختر مزود ذكاء اصطناعي من إعدادات التطبيق وأضف مفتاح API. تقدر تستخدم OpenAI أو Gemini أو DeepSeek أو Mistral أو Groq أو OpenRouter، أو Ollama و LM Studio لو تبغى كل شي يكون عندك على الجهاز. ومع المفتاح يقدر يشتغل على الشاشة بنفسه، يضغط ويكتب لين يخلص المهمة. المفتاح ينحفظ في كمبيوترك بس.

## لو ما اتصل

- تأكد إن نافذة البرنامج مفتوحة وإن الجهازين على نفس الشبكة.
- شغل allow_firewall.bat مرة وحدة كمسؤول. هذا مهم أكثر شي مع نقطة الاتصال، لأن ويندوز يعتبرها شبكة عامة.
- واي فاي الفنادق والكافيهات أحيانا يمنع الأجهزة تشوف بعض، استخدم نقطة اتصال جوالك.
- طفي الـ VPN في الجوال أو الكمبيوتر وقت الاستخدام.
- لو أيقونة الآيفون طلبت رمز، اكتب الرقم اللي في نافذة الكمبيوتر، أو امسح رمز QR من جديد وأضف الأيقونة مرة ثانية.

## ملاحظات

- WifiRemote-v2.apk هو تطبيق الأندرويد. نسخة 2.3 تجمع v2 و v3 في تطبيق واحد، بنفس تصميم ومميزات صفحة الآيفون، وفيها كاميرا الجوال. يلقى الكمبيوتر بنفسه، ويمسح رمز QR بكاميرته، ويظل الجوال مربوط لو تغير عنوان الكمبيوتر، والملفات اللي تنزلها من الكمبيوتر تنحفظ في التنزيلات، والتنبيهات توصلك إشعارات حتى والتطبيق مقفل. وفي ملء الشاشة يخفي أشرطة الجوال، ويلف بالعرض لما تكون شاشة الكمبيوتر عريضة، ويخلي الشاشة ما تطفي. ينثبّت كتحديث فوق v2 ويظل مربوط. ولو كنت ثبّت أول نسخة من 2.3، وكانت بتوقيع مختلف، احذفها مرة وحدة وبعدها ثبّت هذي. ولو عندك v3، ثبّت هذا واربطه مرة وحدة، وبعدها احذف v3. الكود حقه في مجلد android.
- التنبيهات توصل والريموت مفتوح على الجوال. صفحة في المتصفح ما تقدر تصحي الجوال زي التطبيق المثبت، وتطبيق الأندرويد يرسلها إشعارات حتى وهو مقفل.
- ما فيه تطبيق في App Store، الصفحة اللي تضيفها للشاشة الرئيسية تسوي نفس الشغل.

## الملفات

- start_pc_remote.bat يشغل برنامج الكمبيوتر
- open_pairing_page.bat يفتح صفحة الاقتران برمز QR والرقم بخط كبير
- allow_firewall.bat يفتح منافذ جدار الحماية لو احتجت
- WifiRemote-v2.apk تطبيق الأندرويد، نسخة 2.3 (الكود حقه في مجلد android)، وعشان تبنيه شغل android/build.sh على لينكس
- TAILSCALE.md يشرح كيف تستخدم الريموت من أي مكان ببيانات الجوال
- server فيه برنامج الكمبيوتر، و server/web فيه صفحة الريموت وصفحة الاقتران

الجديد أنزله أول في حسابي على اكس: x.com/FahadPrimeXAPK
