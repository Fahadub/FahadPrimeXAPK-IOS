# WifiRemote-v2.apk

The Android app for the remote. Version 2.2 is v2 and v3 in one app. It finds the PC on your network by itself, then opens the remote that the PC program serves, full screen like any app. It is the same remote the iPhone opens in Safari, so the design and every feature match, and a change on the PC shows up here without a new APK.

What the app adds to the page:

- Finds the PC on Wi-Fi, a hotspot or USB tethering (it asks on UDP port 47800, which the PC program answers), and asks saved PCs at their last address when a router drops the question. You can also type the address.
- Scans the QR code in the PC window with its own camera.
- Remembers the PCs you use and opens the last one straight away next time.
- Stays paired when the PC's address changes (a new router address, the phone's hotspot): it carries the session to the new address by itself.
- Downloads from Files go to the phone's Download folder with their own names, Arabic ones too, and you can pick files on the phone to send to the PC.
- Alerts from the PC come as notifications while the app is closed, as long as the PC is busy with something for this phone.
- In the Screen page's full screen, the phone's status and navigation bars go away, the phone turns to landscape for a wide PC screen, and the display stays on while you watch.
- The back button walks back through the remote's pages, then to the page that finds the PC.

It has the package name of v2 (com.wifiremote.v2) and is signed with the same key, so it installs as an update over v2 and keeps its pairing. v3 is a different package: install this one next to it, pair it once, then uninstall v3. Android 5 or newer.

## Build it

On Linux, with a JDK and Android's command-line tools (the full list is at the top of build.sh). The Android 14 framework is downloaded once from Maven Central.

    KEYSTORE_PASS=your-password android/build.sh /path/to/wifiremote-v2.jks

Keep the key file somewhere private and keep it safe: an update installs over the app only when it is signed with the same key. Without a key, build.sh makes a new one, which is fine for your own phones but can't update the published app.

---

# بالعربي

تطبيق الأندرويد للريموت. نسخة 2.2 تجمع v2 و v3 في تطبيق واحد. يدور على الكمبيوتر في شبكتك بنفسه، ويفتح الريموت اللي يعرضه برنامج الكمبيوتر بشاشة كاملة زي أي تطبيق. هو نفس الريموت اللي يفتح في سفاري على الآيفون، فالتصميم وكل المميزات نفسها، وأي تغيير في برنامج الكمبيوتر يطلع هنا بدون APK جديد.

اللي يضيفه التطبيق على الصفحة:

- يلقى الكمبيوتر على الواي فاي أو نقطة الاتصال أو ربط USB، ولو الراوتر ما وصّل السؤال يسأل الأجهزة المحفوظة على آخر عنوان لها. وتقدر تكتب العنوان بنفسك.
- يمسح رمز QR اللي في نافذة الكمبيوتر بكاميرته.
- يحفظ الأجهزة اللي تستخدمها، ويفتح آخر واحد على طول المرة الجاية.
- يظل مربوط لو تغير عنوان الكمبيوتر (عنوان جديد من الراوتر أو نقطة اتصال الجوال)، وينقل الجلسة للعنوان الجديد بنفسه.
- الملفات اللي تنزلها تنحفظ في مجلد التنزيلات بأسمائها، حتى العربية، وتقدر تختار ملفات من الجوال وترسلها للكمبيوتر.
- التنبيهات من الكمبيوتر توصلك إشعارات والتطبيق مقفل، طول ما الكمبيوتر شغال على شي لهذا الجوال.
- في ملء الشاشة بصفحة الشاشة تختفي أشرطة الجوال فوق وتحت، ويلف الجوال بالعرض لما تكون شاشة الكمبيوتر عريضة، وتظل شاشة الجوال شغالة وأنت تتابع.
- زر الرجوع يرجعك بين صفحات الريموت، وبعدها لصفحة البحث عن الكمبيوتر.

اسم الحزمة نفس v2 (com.wifiremote.v2) وموقّع بنفس المفتاح، فينثبّت كتحديث فوق v2 ويظل مربوط. أما v3 فحزمة ثانية: ثبّت هذا جنبه واربطه مرة وحدة، وبعدها احذف v3. يحتاج أندرويد 5 أو أحدث.
