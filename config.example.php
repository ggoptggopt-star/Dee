<?php
// คัดลอกไฟล์นี้เป็น config.php แล้วกรอกค่าตามเซิร์ฟเวอร์ของคุณ
const DB_HOST = 'localhost';
const DB_NAME = 'gooddeeds';
const DB_USER = 'root';
const DB_PASS = '';

// Client ID จาก Google Cloud Console
const GOOGLE_CLIENT_ID = 'YOUR_CLIENT_ID.apps.googleusercontent.com';

// บัญชีผู้ดูแลระบบ (สร้าง hash ด้วย: php -r "echo password_hash('รหัสใหม่', PASSWORD_DEFAULT);")
const ADMIN_USER = 'admin';
const ADMIN_PASS_HASH = '$2y$10$REPLACE_WITH_PASSWORD_HASH';

const MAX_SCORE = 10;          // คะแนนสูงสุดต่อความดี
const MAX_SUBMIT_PER_DAY = 5;  // จำกัดการส่งต่อวันต่อคน
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
