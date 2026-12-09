# เว็บทำความดี (XAMPP: PHP + MySQL)

ผู้ใช้ล็อกอินด้วย Gmail → ส่งความดี (+รูป) → แอดมินให้คะแนน 1–10 → ขึ้นอันดับ

## ติดตั้ง
1. ติดตั้ง XAMPP แล้วเปิด **Apache** และ **MySQL** ใน XAMPP Control Panel
2. คัดลอกโฟลเดอร์ `DSS` ทั้งหมดไปไว้ที่ `C:\xampp\htdocs\dss` (ใช้ชื่อโฟลเดอร์อะไรก็ได้)
3. เปิด http://localhost/phpmyadmin → แท็บ **Import** → เลือกไฟล์ `schema.sql` → Go
4. สร้าง Google Client ID
   - เข้า https://console.cloud.google.com/ → สร้างโปรเจกต์
   - APIs & Services → OAuth consent screen → External → กรอกชื่อแอป
   - Credentials → Create credentials → **OAuth client ID** → ชนิด **Web application**
   - Authorized JavaScript origins ใส่ `http://localhost` (ถ้าใช้พอร์ตอื่นใส่ เช่น `http://localhost:8080`)
   - คัดลอก Client ID
5. แก้ `config.php`: ใส่ `GOOGLE_CLIENT_ID`, อีเมลแอดมินใน `ADMIN_EMAILS` (และรหัสผ่าน MySQL ถ้าตั้งไว้)
6. เปิด http://localhost/dss/

## การใช้งาน
- ผู้ที่ล็อกอินด้วยอีเมลใน `ADMIN_EMAILS` จะเห็นเมนู **แอดมิน** สำหรับให้คะแนน/ปฏิเสธ (แก้คะแนนซ้ำได้ ระบบคำนวณคะแนนรวมใหม่ให้)
- ผู้ใช้ส่งได้ไม่เกิน 5 รายการ/วัน (ปรับที่ `config.php`)

## แก้ปัญหา
- **ล็อกอินแล้วขึ้น "ยืนยันตัวตนกับ Google ไม่สำเร็จ"**: ตรวจว่า Client ID ถูกต้อง และ PHP เรียก HTTPS ได้ ถ้า XAMPP ไม่มี CA bundle ให้ดาวน์โหลด https://curl.se/ca/cacert.pem ไปไว้ที่ `C:\xampp\php\extras\ssl\cacert.pem` แล้วตั้ง `curl.cainfo` ใน `php.ini` ให้ชี้ไฟล์นั้น จากนั้นรีสตาร์ต Apache
- **ปุ่ม Google ไม่ขึ้น**: ต้องเปิดผ่าน `http://localhost` (ไม่ใช่เปิดไฟล์ตรงๆ) และ origin ต้องตรงกับที่ตั้งใน Google Console
- **อัปโหลดรูปไม่ได้**: ตรวจ `upload_max_filesize` ใน `php.ini` ให้ ≥ 3M
- ถ้านำขึ้นเว็บจริง ควรใช้ HTTPS และตั้ง `session.cookie_secure=1`

## โครงสร้าง
`index.html` หน้าเว็บ · `css/style.css` ธีม (มือถือ=แถบเมนูล่าง, คอม=แถบบน) · `js/app.js` ฝั่งหน้าเว็บ · `api.php` API · `config.php` ตั้งค่า · `schema.sql` ฐานข้อมูล · `uploads/` รูปหลักฐาน
