<?php
date_default_timezone_set('Asia/Bangkok');
require __DIR__ . '/config.php';

const REMEMBER_COOKIE = 'dss_remember';
const REMEMBER_TTL = 2592000; // 30 วัน

function is_https(): bool {
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
}
function remember_secret(): string {
    return hash('sha256', ADMIN_PASS_HASH . '|' . GOOGLE_CLIENT_ID . '|dss-remember-v1', true);
}
function set_remember_cookie(int $uid): void {
    $payload = rtrim(strtr(base64_encode(json_encode(['uid' => $uid, 'exp' => time() + REMEMBER_TTL])), '+/', '-_'), '=');
    $sig = hash_hmac('sha256', $payload, remember_secret());
    setcookie(REMEMBER_COOKIE, $payload . '.' . $sig, [
        'expires' => time() + REMEMBER_TTL,
        'path' => '/',
        'httponly' => true,
        'secure' => is_https(),
        'samesite' => 'Lax',
    ]);
}
function clear_remember_cookie(): void {
    setcookie(REMEMBER_COOKIE, '', [
        'expires' => time() - 3600,
        'path' => '/',
        'httponly' => true,
        'secure' => is_https(),
        'samesite' => 'Lax',
    ]);
    unset($_COOKIE[REMEMBER_COOKIE]);
}
function restore_remember_uid(): ?int {
    $raw = (string)($_COOKIE[REMEMBER_COOKIE] ?? '');
    if ($raw === '' || !str_contains($raw, '.')) return null;
    [$payload, $sig] = explode('.', $raw, 2);
    $expected = hash_hmac('sha256', $payload, remember_secret());
    if (!hash_equals($expected, $sig)) { clear_remember_cookie(); return null; }
    $json = base64_decode(strtr($payload, '-_', '+/'), true);
    $data = $json ? json_decode($json, true) : null;
    if (!$data || empty($data['uid']) || ($data['exp'] ?? 0) < time()) {
        clear_remember_cookie();
        return null;
    }
    return (int)$data['uid'];
}

session_set_cookie_params(['httponly' => true, 'secure' => is_https(), 'samesite' => 'Lax', 'path' => '/']);
session_start();
header('Content-Type: application/json; charset=utf-8');

function out($data, int $code = 200): void {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}
function db(): PDO {
    static $pdo;
    if (!$pdo) {
        $pdo = new PDO('mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
    }
    return $pdo;
}
function current_user(): ?array {
    if (!empty($_SESSION['is_admin'])) {
        return ['id' => 0, 'prefix' => '', 'name' => ADMIN_USER, 'email' => '', 'photo' => null,
            'student_id' => '', 'class_level' => '', 'department' => '', 'phone' => '',
            'profile_completed' => 1, 'name_changed' => 0, 'role' => 'admin', 'total_score' => 0];
    }
    $restored = false;
    if (empty($_SESSION['uid'])) {
        $rid = restore_remember_uid();
        if (!$rid) return null;
        $_SESSION['uid'] = $rid;
        $restored = true;
    }
    $s = db()->prepare('SELECT id,prefix,name,email,photo,student_id,class_level,department,phone,profile_completed,name_changed,role,total_score FROM users WHERE id=?');
    $s->execute([$_SESSION['uid']]);
    $u = $s->fetch() ?: null;
    if (!$u) {
        unset($_SESSION['uid']);
        clear_remember_cookie();
        return null;
    }
    if ($restored) set_remember_cookie((int)$u['id']);
    return $u;
}
function need_user(): array {
    $u = current_user();
    if (!$u || (int)$u['id'] <= 0) out(['error' => 'กรุณาเข้าสู่ระบบด้วยบัญชีผู้ใช้'], 401);
    return $u;
}
function need_admin(): array {
    if (empty($_SESSION['is_admin'])) out(['error' => 'เฉพาะแอดมินเท่านั้น'], 403);
    return ['id' => null, 'name' => ADMIN_USER, 'role' => 'admin'];
}
function verify_google_token(string $idToken): ?array {
    $url = 'https://oauth2.googleapis.com/tokeninfo?id_token=' . urlencode($idToken);
    $body = false;
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10]);
        // XAMPP บน Windows บางเครื่องไม่มี CA bundle: ดู README หัวข้อแก้ปัญหา SSL
        $body = curl_exec($ch);
        curl_close($ch);
    } else {
        $body = @file_get_contents($url);
    }
    $d = $body ? json_decode($body, true) : null;
    if (!$d || ($d['aud'] ?? '') !== GOOGLE_CLIENT_ID) return null;
    if (($d['email_verified'] ?? '') !== 'true' && ($d['email_verified'] ?? false) !== true) return null;
    if (($d['exp'] ?? 0) < time()) return null;
    return $d;
}

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];
if ($method === 'POST' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'dss') {
    out(['error' => 'bad request'], 400);   // กัน CSRF
}
$in = json_decode(file_get_contents('php://input'), true) ?: [];

try {
switch ($action) {

case 'config':
    out(['client_id' => GOOGLE_CLIENT_ID, 'max_score' => MAX_SCORE]);

case 'me':
    out(['user' => current_user()]);

case 'login': {
    $g = verify_google_token((string)($in['credential'] ?? ''));
    if (!$g) out(['error' => 'ยืนยันตัวตนกับ Google ไม่สำเร็จ'], 401);
    $email = strtolower($g['email']);
    $role = 'user';
    $s = db()->prepare("INSERT INTO users (google_sub,email,name,photo,role) VALUES (?,?,?,?,?)
        ON DUPLICATE KEY UPDATE email=VALUES(email),
        name=IF(profile_completed=1,name,VALUES(name)),
        photo=IF(photo IS NOT NULL AND photo LIKE 'uploads/%',photo,VALUES(photo)),
        role=VALUES(role)");
    $s->execute([$g['sub'], $email, $g['name'] ?? $email, $g['picture'] ?? null, $role]);
    $s = db()->prepare('SELECT id FROM users WHERE google_sub=?');
    $s->execute([$g['sub']]);
    session_regenerate_id(true);
    unset($_SESSION['is_admin']);
    $uid = (int)$s->fetchColumn();
    $_SESSION['uid'] = $uid;
    set_remember_cookie($uid);
    out(['user' => current_user()]);
}

case 'admin_login': {
    $user = trim((string)($in['username'] ?? ''));
    $pass = (string)($in['password'] ?? '');
    if (!hash_equals(ADMIN_USER, $user) || !password_verify($pass, ADMIN_PASS_HASH)) {
        out(['error' => 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง'], 401);
    }
    session_regenerate_id(true);
    unset($_SESSION['uid']);
    clear_remember_cookie();
    $_SESSION['is_admin'] = true;
    out(['user' => current_user()]);
}

case 'logout':
    clear_remember_cookie();
    $_SESSION = [];
    session_destroy();
    out(['ok' => true]);

case 'profile_save': {
    $u = need_user();
    $alreadyCompleted = !empty($u['profile_completed']);
    $nameLocked = $alreadyCompleted && !empty($u['name_changed']);

    $prefix = $nameLocked ? $u['prefix'] : trim((string)($_POST['prefix'] ?? ''));
    $name = $nameLocked ? $u['name'] : trim((string)($_POST['name'] ?? ''));
    $student_id = trim((string)($_POST['student_id'] ?? ''));
    $class_level = trim((string)($_POST['class_level'] ?? ''));
    $department = trim((string)($_POST['department'] ?? ''));
    $phone = trim((string)($_POST['phone'] ?? ''));

    if ($prefix === '' || mb_strlen($prefix) > 20) out(['error' => 'กรุณาเลือกคำนำหน้าชื่อ'], 422);
    if ($name === '' || mb_strlen($name) > 150) out(['error' => 'กรุณากรอกชื่อ-นามสกุล'], 422);
    if ($student_id === '' || mb_strlen($student_id) > 30) out(['error' => 'กรุณากรอกรหัสนักศึกษา'], 422);
    if ($class_level === '' || mb_strlen($class_level) > 40) out(['error' => 'กรุณาเลือกระดับชั้น'], 422);
    if ($department === '' || mb_strlen($department) > 100) out(['error' => 'กรุณากรอกสาขาวิชา / แผนก'], 422);
    if ($phone === '' || mb_strlen($phone) > 20 || !preg_match('/^[0-9+\-\s]{9,20}$/', $phone)) {
        out(['error' => 'กรุณากรอกเบอร์โทรศัพท์ให้ถูกต้อง'], 422);
    }

    $photo = $u['photo'];
    if (!empty($_FILES['photo']['name']) && $_FILES['photo']['error'] !== UPLOAD_ERR_NO_FILE) {
        $f = $_FILES['photo'];
        if ($f['error'] !== UPLOAD_ERR_OK || $f['size'] > MAX_UPLOAD_BYTES) out(['error' => 'ไม่สามารถอัปโหลดรูปโปรไฟล์ได้'], 422);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
        $ext = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'][$mime] ?? null;
        if (!$ext) out(['error' => 'รองรับเฉพาะไฟล์ภาพ JPG, PNG, WebP'], 422);
        $fname = 'av_' . bin2hex(random_bytes(10)) . '.' . $ext;
        if (!move_uploaded_file($f['tmp_name'], __DIR__ . '/uploads/' . $fname)) out(['error' => 'บันทึกรูปโปรไฟล์ไม่สำเร็จ'], 500);
        if (!empty($u['photo']) && str_starts_with($u['photo'], 'uploads/av_')) {
            $old = __DIR__ . '/' . $u['photo'];
            if (is_file($old)) @unlink($old);
        }
        $photo = 'uploads/' . $fname;
    }

    if (empty($photo) || !str_starts_with((string)$photo, 'uploads/av_')) {
        out(['error' => 'กรุณาอัปโหลดรูปโปรไฟล์'], 422);
    }

    $nameChanged = (int)!empty($u['name_changed']);
    if ($alreadyCompleted && !$nameLocked && ($prefix !== $u['prefix'] || $name !== $u['name'])) {
        $nameChanged = 1;
    }

    $s = db()->prepare('UPDATE users SET prefix=?,name=?,photo=?,student_id=?,class_level=?,department=?,phone=?,profile_completed=1,name_changed=? WHERE id=?');
    $s->execute([$prefix, $name, $photo, $student_id, $class_level, $department, $phone, $nameChanged, $u['id']]);
    out(['user' => current_user()]);
}

case 'submit': {
    $u = need_user();
    if (empty($u['profile_completed']) || empty($u['photo']) || !str_starts_with((string)$u['photo'], 'uploads/av_')) {
        out(['error' => 'กรุณากรอกข้อมูลส่วนตัวและอัปโหลดรูปโปรไฟล์ให้ครบถ้วนก่อนบันทึกความดี'], 403);
    }
    $title = trim((string)($_POST['title'] ?? ''));
    $detail = trim((string)($_POST['detail'] ?? ''));
    $date = (string)($_POST['done_date'] ?? '');
    if ($title === '' || mb_strlen($title) > 120) out(['error' => 'กรุณากรอกหัวข้อ (ไม่เกิน 120 ตัวอักษร)'], 422);
    if ($detail === '' || mb_strlen($detail) > 2000) out(['error' => 'กรุณากรอกรายละเอียด (ไม่เกิน 2000 ตัวอักษร)'], 422);
    $dt = DateTime::createFromFormat('!Y-m-d', $date);
    if (!$dt || $dt->format('Y-m-d') !== $date || $dt > new DateTime('today')) out(['error' => 'วันที่ไม่ถูกต้อง'], 422);

    $s = db()->prepare('SELECT COUNT(*) FROM deeds WHERE user_id=? AND created_at >= CURDATE()');
    $s->execute([$u['id']]);
    if ($s->fetchColumn() >= MAX_SUBMIT_PER_DAY) out(['error' => 'ส่งรายการครบจำนวนที่กำหนดสำหรับวันนี้แล้ว (' . MAX_SUBMIT_PER_DAY . ' รายการ/วัน)'], 429);

    $image = null;
    if (!empty($_FILES['image']['name']) && $_FILES['image']['error'] !== UPLOAD_ERR_NO_FILE) {
        $f = $_FILES['image'];
        if ($f['error'] !== UPLOAD_ERR_OK || $f['size'] > MAX_UPLOAD_BYTES) out(['error' => 'ไม่สามารถอัปโหลดภาพหลักฐานได้'], 422);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
        $ext = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'][$mime] ?? null;
        if (!$ext) out(['error' => 'รองรับเฉพาะ JPG, PNG, WebP'], 422);
        $image = bin2hex(random_bytes(12)) . '.' . $ext;
        if (!move_uploaded_file($f['tmp_name'], __DIR__ . '/uploads/' . $image)) out(['error' => 'อัปโหลดรูปไม่สำเร็จ'], 500);
    }
    $s = db()->prepare('INSERT INTO deeds (user_id,title,detail,done_date,image) VALUES (?,?,?,?,?)');
    $s->execute([$u['id'], $title, $detail, $date, $image]);
    out(['ok' => true]);
}

case 'mine': {
    $u = need_user();
    $s = db()->prepare('SELECT id,title,detail,done_date,image,status,score,admin_comment,created_at FROM deeds WHERE user_id=? ORDER BY id DESC LIMIT 100');
    $s->execute([$u['id']]);
    out(['deeds' => $s->fetchAll(), 'user' => $u]);
}

case 'delete': {
    $u = need_user();
    $s = db()->prepare("DELETE FROM deeds WHERE id=? AND user_id=? AND status='pending'");
    $s->execute([(int)($in['id'] ?? 0), $u['id']]);
    out(['ok' => $s->rowCount() > 0]);
}

case 'board': {
    $month = ($_GET['period'] ?? '') === 'month';
    if ($month) {
        $sql = "SELECT u.prefix,u.name,u.photo,u.class_level,u.department,SUM(d.score) AS total_score FROM deeds d JOIN users u ON u.id=d.user_id
                WHERE d.status='approved' AND d.reviewed_at >= DATE_FORMAT(CURDATE(),'%Y-%m-01')
                GROUP BY u.id HAVING total_score>0 ORDER BY total_score DESC LIMIT 50";
    } else {
        $sql = "SELECT prefix,name,photo,class_level,department,total_score FROM users WHERE total_score>0 ORDER BY total_score DESC LIMIT 50";
    }
    $stats = db()->query("SELECT (SELECT COUNT(*) FROM users) users, (SELECT COUNT(*) FROM deeds WHERE status='approved') deeds")->fetch();
    out(['board' => db()->query($sql)->fetchAll(), 'stats' => $stats]);
}

case 'admin_list': {
    need_admin();
    $s = db()->query('SELECT d.id,d.title,d.detail,d.done_date,d.image,d.status,d.score,d.admin_comment,d.created_at,
        u.prefix AS user_prefix,u.name AS user_name,u.email AS user_email,u.student_id,u.class_level,u.department,u.phone
        FROM deeds d JOIN users u ON u.id=d.user_id ORDER BY (d.status="pending") DESC, d.id DESC LIMIT 200');
    out(['deeds' => $s->fetchAll()]);
}

case 'review': {
    $a = need_admin();
    $id = (int)($in['id'] ?? 0);
    $status = $in['status'] ?? '';
    $score = (int)($in['score'] ?? 0);
    $comment = mb_substr(trim((string)($in['comment'] ?? '')), 0, 300);
    if (!in_array($status, ['approved', 'rejected'], true)) out(['error' => 'สถานะไม่ถูกต้อง'], 422);
    if ($status === 'approved' && ($score < 1 || $score > MAX_SCORE)) out(['error' => 'คะแนนต้องอยู่ระหว่าง 1–' . MAX_SCORE], 422);
    if ($status === 'rejected') $score = 0;

    $pdo = db();
    $pdo->beginTransaction();
    $s = $pdo->prepare('SELECT user_id FROM deeds WHERE id=? FOR UPDATE');
    $s->execute([$id]);
    $uid = $s->fetchColumn();
    if (!$uid) { $pdo->rollBack(); out(['error' => 'ไม่พบรายการ'], 404); }
    $pdo->prepare('UPDATE deeds SET status=?,score=?,admin_comment=?,reviewed_by=?,reviewed_at=NOW() WHERE id=?')
        ->execute([$status, $score, $comment, $a['id'], $id]);
    // คำนวณคะแนนรวมใหม่จากรายการที่อนุมัติ จึงให้คะแนนซ้ำ/แก้ไขได้โดยไม่ผิดเพี้ยน
    $pdo->prepare("UPDATE users SET total_score=(SELECT COALESCE(SUM(score),0) FROM deeds WHERE user_id=? AND status='approved') WHERE id=?")
        ->execute([$uid, $uid]);
    $pdo->commit();
    out(['ok' => true]);
}

default:
    out(['error' => 'unknown action'], 404);
}
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log($e->getMessage());
    out(['error' => 'เกิดข้อผิดพลาดของระบบ (ตรวจสอบการเชื่อมต่อฐานข้อมูล)'], 500);
}
