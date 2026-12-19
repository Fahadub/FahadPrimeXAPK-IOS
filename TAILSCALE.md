# Remote from anywhere (Tailscale)

At home the phone finds the PC on the Wi-Fi by itself. Away from home, over mobile data, it can't reach the PC directly: most home internet connections, especially through a 4G router, don't let anything in from the internet. Tailscale fixes that. It puts the phone and the PC in a small private network of their own, so the remote works from anywhere, the same as at home.

## What you need

On the PC:

- The remote program (start_pc_remote.bat), as usual.
- Tailscale for Windows, from tailscale.com/download. It's free for personal use.

On the phone:

- The remote: WifiRemote-v2.apk on Android, or the remote page in Safari on iPhone.
- Tailscale, from Google Play or the App Store.

Both have to be signed in to the same Tailscale account.

## Setting it up (once)

1. Install Tailscale on the PC and sign in.
2. Install Tailscale on the phone and sign in with the same account. Tap Connect, and allow the VPN when the phone asks. A key icon shows at the top of the screen.
3. Find the PC's Tailscale address. Open Tailscale on the PC or the phone: it's next to the PC's name and starts with 100 (something like 100.x.x.x).
4. In the Android app, type that address under "or type the PC's address" and tap Connect. On iPhone, open http://100.x.x.x:47801 in Safari.
5. The first time, it asks for the 6 digit code from the PC window, like the first pairing. After that it doesn't ask again.

## Every day

- Keep Tailscale on in the phone (the key icon).
- Open the remote. It works at home and over mobile data.
- If it doesn't find the PC, type the Tailscale address again.
- The PC has to be on, with the remote program running.

## Notes

- The phone and the PC talk directly, encrypted end to end. Nothing is opened on the router.
- Type the address as numbers (100.x.x.x).
- Tailscale signs each device out after 180 days unless you turn that off: on the Tailscale website, open Machines, pick the device and choose Disable key expiry.
- The app's own mobile data mode needs a port opened on the router. That doesn't work behind a 4G router, or when the internet provider shares one address between many homes. Tailscale doesn't need any of that.


# بالعربي

في البيت الجوال يلقى الكمبيوتر على الواي فاي بنفسه. بس برا البيت ببيانات الجوال، ما يقدر يوصل للكمبيوتر مباشرة: أغلب اتصالات الإنترنت في البيوت، خصوصا اللي عن طريق راوتر 4G، ما تسمح لشي يدخل من الإنترنت. Tailscale يحل هالشي: يحط الجوال والكمبيوتر في شبكة خاصة صغيرة لهم، فيشتغل الريموت من أي مكان زي ما يشتغل في البيت.

## المطلوب

في الكمبيوتر:

- برنامج الريموت (start_pc_remote.bat) زي العادة.
- Tailscale للويندوز من tailscale.com/download، وهو مجاني للاستخدام الشخصي.

في الجوال:

- الريموت: WifiRemote-v2.apk في الأندرويد، أو صفحة الريموت في سفاري على الآيفون.
- Tailscale من Google Play أو App Store.

ولازم الاثنين يكونون داخلين بنفس حساب Tailscale.

## الإعداد (مرة وحدة)

1. ثبّت Tailscale في الكمبيوتر وسجّل دخولك.
2. ثبّت Tailscale في الجوال وسجّل بنفس الحساب. اضغط Connect، ووافق على الـVPN لما يسألك الجوال. بيطلع رمز مفتاح فوق الشاشة.
3. اعرف عنوان الكمبيوتر في Tailscale. افتح Tailscale في الكمبيوتر أو الجوال: تلقاه جنب اسم الكمبيوتر، ويبدأ بـ 100 (زي 100.x.x.x).
4. في تطبيق الأندرويد اكتب هالعنوان تحت «أو اكتب عنوان الكمبيوتر» واضغط اتصال. وفي الآيفون افتح http://100.x.x.x:47801 في سفاري.
5. أول مرة بيطلب الرقم اللي من 6 خانات من نافذة البرنامج، زي أول اقتران. وبعدها ما يطلبه مرة ثانية.

## كل يوم

- خل Tailscale شغال في الجوال (رمز المفتاح).
- افتح الريموت، يشتغل في البيت وببيانات الجوال.
- لو ما لقى الكمبيوتر، اكتب عنوان Tailscale مرة ثانية.
- لازم الكمبيوتر يكون شغال وبرنامج الريموت مفتوح.

## ملاحظات

- الجوال والكمبيوتر يتكلمون مباشرة، والاتصال مشفر من الطرفين. وما ينفتح أي شي في الراوتر.
- اكتب العنوان بالأرقام (100.x.x.x).
- Tailscale يطلّع كل جهاز من الحساب بعد 180 يوم إلا إذا لغيت هالشي: من موقع Tailscale افتح Machines واختر الجهاز واضغط Disable key expiry.
- وضع بيانات الجوال الخاص بالتطبيق يحتاج فتح منفذ في الراوتر، وهذا ما يشتغل ورا راوتر 4G أو لما مزود الإنترنت يشارك عنوان واحد بين بيوت كثير. Tailscale ما يحتاج شي من هذا.
