<?php
date_default_timezone_set('Asia/Bangkok');
require __DIR__ . '/config.php';

const REMEMBER_COOKIE = 'dss_remember';
const REMEMBER_TTL = 2592000; // 30 วัน

const DEFAULT_TOPICS = [
    'มีน้ำใจช่วยเหลือผู้อื่น',
    'พูดดี คิดดี ทำดี',
    'รู้จักแบ่งปัน',
    'ซื่อสัตย์สุจริต',
    'กตัญญูต่อผู้มีพระคุณ',
    'รักษาความสะอาด',
    'จิตอาสาพัฒนาสังคม',
    'เคารพกฎระเบียบ',
    'ช่วยเหลือผู้สูงอายุ',
    'ให้อภัยซึ่งกันและกัน',
    'ไม่เอาเปรียบผู้อื่น',
    'บริจาคสิ่งของ',
    'ดูแลรักษาสิ่งแวดล้อม',
    'สร้างความสามัคคี',
    'มีวินัยในตนเอง',
    'ให้กำลังใจผู้อื่น',
    'ช่วยเหลือผู้ยากไร้',
    'ทำบุญตามกำลัง',
    'เสียสละเพื่อส่วนรวม',
    'ทำดีโดยไม่หวังผลตอบแทน',
];

function is_https(): bool {
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
}
function remember_secret(): string {
    return hash('sha256', ADMIN_PASS_HASH . '|' . GOOGLE_CLIENT_ID . '|dss-remember-v1', true);
}
function user_verify_code(int $uid, string $googleSub): string {
    return substr(hash_hmac('sha256', "verify:{$uid}:{$googleSub}", remember_secret()), 0, 16);
}
function deed_verify_code(int $deedId, int $uid): string {
    return substr(hash_hmac('sha256', "cert:{$deedId}:{$uid}", remember_secret()), 0, 16);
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
function ensure_topics_schema(PDO $pdo): void {
    static $ready = false;
    if ($ready) return;
    $ready = true;
    $pdo->exec("CREATE TABLE IF NOT EXISTS topics (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(150) NOT NULL,
        stars TINYINT UNSIGNED NOT NULL DEFAULT 1,
        is_special TINYINT(1) NOT NULL DEFAULT 0,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $cols = $pdo->query("SHOW COLUMNS FROM deeds LIKE 'topic_id'")->fetchAll();
    if (!$cols) {
        $pdo->exec("ALTER TABLE deeds ADD COLUMN topic_id INT UNSIGNED NULL AFTER user_id, ADD INDEX (topic_id)");
    }
    $cols2 = $pdo->query("SHOW COLUMNS FROM deeds LIKE 'expected_stars'")->fetchAll();
    if (!$cols2) {
        $pdo->exec("ALTER TABLE deeds ADD COLUMN expected_stars TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER score");
    }
    $stCol = $pdo->query("SHOW COLUMNS FROM deeds LIKE 'status'")->fetch();
    if ($stCol && !str_contains((string)($stCol['Type'] ?? ''), "'revision'")) {
        $pdo->exec("ALTER TABLE deeds MODIFY COLUMN status ENUM('pending','revision','approved','rejected') NOT NULL DEFAULT 'pending'");
    }
    $ctCol = $pdo->query("SHOW COLUMNS FROM topics LIKE 'cert_theme'")->fetchAll();
    if (!$ctCol) {
        $pdo->exec("ALTER TABLE topics ADD COLUMN cert_theme VARCHAR(20) NOT NULL DEFAULT 'maroon' AFTER is_active, ADD COLUMN cert_text VARCHAR(500) NOT NULL DEFAULT '' AFTER cert_theme");
    }
    if ((int)$pdo->query("SELECT COUNT(*) FROM topics")->fetchColumn() === 0) {
        $ins = $pdo->prepare("INSERT INTO topics (title,stars,is_special,is_active,sort_order) VALUES (?,1,0,1,?)");
        foreach (DEFAULT_TOPICS as $i => $t) {
            $ins->execute([$t, $i + 1]);
        }
    }
}
function db(): PDO {
    static $pdo;
    if (!$pdo) {
        $pdo = new PDO('mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        ensure_topics_schema($pdo);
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
    $s = db()->prepare('SELECT id,google_sub,prefix,name,email,photo,student_id,class_level,department,phone,profile_completed,name_changed,role,total_score FROM users WHERE id=?');
    $s->execute([$_SESSION['uid']]);
    $u = $s->fetch() ?: null;
    if (!$u) {
        unset($_SESSION['uid']);
        clear_remember_cookie();
        return null;
    }
    $u['verify_code'] = user_verify_code((int)$u['id'], (string)$u['google_sub']);
    unset($u['google_sub']);
    if ($restored) set_remember_cookie((int)$u['id']);
    return $u;
}
function need_user(): array {
    $u = current_user();
    if (!$u || (int)$u['id'] <= 0) out(['error' => 'กรุณาเข้าสู่ระบบด้วยบัญชีผู้ใช้'], 401);
    return $u;
}
function need_admin(): array {
    if (empty($_SESSION['is_admin'])) out(['error' => 'เฉพาะผู้ดูแลระบบเท่านั้น'], 403);
    return ['id' => null, 'name' => ADMIN_USER, 'role' => 'admin'];
}
function verify_google_token(string $idToken): ?array {
    $url = 'https://oauth2.googleapis.com/tokeninfo?id_token=' . urlencode($idToken);
    $body = false;
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10]);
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
    out(['error' => 'bad request'], 400);
}
$in = json_decode(file_get_contents('php://input'), true) ?: [];

try {
switch ($action) {

case 'config':
    out(['client_id' => GOOGLE_CLIENT_ID]);

case 'me':
    out(['user' => current_user()]);

case 'topics': {
    $s = db()->query('SELECT id,title,stars,is_special FROM topics WHERE is_active=1 ORDER BY is_special DESC, sort_order ASC, id ASC');
    out(['topics' => $s->fetchAll()]);
}

case 'verify': {
    $did = (int)($_GET['d'] ?? 0);
    $uid = (int)($_GET['u'] ?? 0);
    $code = trim((string)($_GET['c'] ?? ''));
    if ($code === '') out(['error' => 'รหัสตรวจสอบไม่ถูกต้อง'], 404);

    if ($did > 0) {
        $s = db()->prepare("SELECT d.id,d.user_id,d.title,d.score,d.done_date,d.reviewed_at,d.status,
            COALESCE(t.is_special,0) AS is_special,COALESCE(t.cert_theme,'maroon') AS cert_theme,COALESCE(t.cert_text,'') AS cert_text,
            u.prefix,u.name,u.photo,u.student_id,u.class_level,u.department
            FROM deeds d JOIN users u ON u.id=d.user_id LEFT JOIN topics t ON t.id=d.topic_id
            WHERE d.id=? AND d.status='approved'");
        $s->execute([$did]);
        $r = $s->fetch();
        if (!$r || !hash_equals(deed_verify_code((int)$r['id'], (int)$r['user_id']), $code)) {
            out(['error' => 'ไม่พบข้อมูลเกียรติบัตรหรือรหัสตรวจสอบไม่ถูกต้อง'], 404);
        }
        out(['valid' => true, 'type' => 'cert', 'cert' => $r, 'code' => $code]);
    }

    if ($uid <= 0) out(['error' => 'รหัสตรวจสอบไม่ถูกต้อง'], 404);
    $s = db()->prepare('SELECT id,google_sub,prefix,name,photo,student_id,class_level,department,total_score FROM users WHERE id=?');
    $s->execute([$uid]);
    $u = $s->fetch();
    if (!$u || !hash_equals(user_verify_code((int)$u['id'], (string)$u['google_sub']), $code)) {
        out(['error' => 'ไม่พบข้อมูลหรือรหัสตรวจสอบไม่ถูกต้อง'], 404);
    }
    $c = db()->prepare("SELECT COUNT(*) FROM deeds WHERE user_id=? AND status='approved'");
    $c->execute([$uid]);
    $approved = (int)$c->fetchColumn();
    $rec = db()->prepare("SELECT title,done_date,score FROM deeds WHERE user_id=? AND status='approved' ORDER BY reviewed_at DESC, id DESC LIMIT 10");
    $rec->execute([$uid]);
    unset($u['google_sub']);
    out(['valid' => true, 'type' => 'report', 'user' => $u, 'approved' => $approved, 'recent' => $rec->fetchAll(), 'code' => $code]);
}

case 'certs': {
    $u = need_user();
    $s = db()->prepare("SELECT d.id,d.title,d.score,d.done_date,d.reviewed_at,
        COALESCE(t.cert_theme,'maroon') AS cert_theme,COALESCE(t.cert_text,'') AS cert_text
        FROM deeds d JOIN topics t ON t.id=d.topic_id
        WHERE d.user_id=? AND d.status='approved' AND t.is_special=1
        ORDER BY d.reviewed_at DESC, d.id DESC LIMIT 100");
    $s->execute([$u['id']]);
    $rows = $s->fetchAll();
    foreach ($rows as &$r) {
        $r['verify_code'] = deed_verify_code((int)$r['id'], (int)$u['id']);
    }
    unset($r);
    out(['certs' => $rows, 'user' => $u]);
}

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
    $topicId = (int)($_POST['topic_id'] ?? 0);
    $st = db()->prepare('SELECT id,title,stars FROM topics WHERE id=? AND is_active=1');
    $st->execute([$topicId]);
    $topic = $st->fetch();
    if (!$topic) out(['error' => 'กรุณาเลือกหัวข้อความดี'], 422);

    $detail = trim((string)($_POST['detail'] ?? ''));
    $date = (string)($_POST['done_date'] ?? '');
    if ($detail === '' || mb_strlen($detail) > 2000) out(['error' => 'กรุณากรอกรายละเอียด (ไม่เกิน 2000 ตัวอักษร)'], 422);
    $dt = DateTime::createFromFormat('!Y-m-d', $date);
    if (!$dt || $dt->format('Y-m-d') !== $date || $dt > new DateTime('today')) out(['error' => 'วันที่ไม่ถูกต้อง'], 422);

    $s = db()->prepare('SELECT COUNT(*) FROM deeds WHERE user_id=? AND created_at >= CURDATE()');
    $s->execute([$u['id']]);
    if ($s->fetchColumn() >= MAX_SUBMIT_PER_DAY) out(['error' => 'ส่งรายการครบจำนวนที่กำหนดสำหรับวันนี้แล้ว (' . MAX_SUBMIT_PER_DAY . ' รายการ/วัน)'], 429);

    if (empty($_FILES['image']['name']) || $_FILES['image']['error'] === UPLOAD_ERR_NO_FILE) {
        out(['error' => 'กรุณาแนบภาพหลักฐานการทำความดี'], 422);
    }
    $f = $_FILES['image'];
    if ($f['error'] !== UPLOAD_ERR_OK || $f['size'] > MAX_UPLOAD_BYTES) out(['error' => 'ไม่สามารถอัปโหลดภาพหลักฐานได้'], 422);
    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
    $ext = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'][$mime] ?? null;
    if (!$ext) out(['error' => 'รองรับเฉพาะ JPG, PNG, WebP'], 422);
    $image = bin2hex(random_bytes(12)) . '.' . $ext;
    if (!move_uploaded_file($f['tmp_name'], __DIR__ . '/uploads/' . $image)) out(['error' => 'อัปโหลดรูปไม่สำเร็จ'], 500);
    $s = db()->prepare('INSERT INTO deeds (user_id,topic_id,title,detail,done_date,image,expected_stars) VALUES (?,?,?,?,?,?,?)');
    $s->execute([$u['id'], $topic['id'], $topic['title'], $detail, $date, $image, max(1, (int)$topic['stars'])]);
    out(['ok' => true]);
}

case 'mine': {
    $u = need_user();
    $s = db()->prepare('SELECT d.id,d.topic_id,d.title,d.detail,d.done_date,d.image,d.status,d.score,d.expected_stars,d.admin_comment,d.created_at,COALESCE(t.is_special,0) AS is_special
        FROM deeds d LEFT JOIN topics t ON t.id=d.topic_id WHERE d.user_id=? ORDER BY d.id DESC LIMIT 100');
    $s->execute([$u['id']]);
    out(['deeds' => $s->fetchAll(), 'user' => $u]);
}

case 'delete': {
    $u = need_user();
    $s = db()->prepare("DELETE FROM deeds WHERE id=? AND user_id=? AND status IN ('pending','revision')");
    $s->execute([(int)($in['id'] ?? 0), $u['id']]);
    out(['ok' => $s->rowCount() > 0]);
}

case 'resubmit': {
    $u = need_user();
    $id = (int)($_POST['id'] ?? 0);
    $cur = db()->prepare("SELECT id,image,status FROM deeds WHERE id=? AND user_id=?");
    $cur->execute([$id, $u['id']]);
    $row = $cur->fetch();
    if (!$row || $row['status'] !== 'revision') out(['error' => 'รายการนี้ไม่สามารถแก้ไขได้'], 403);

    $topicId = (int)($_POST['topic_id'] ?? 0);
    $st = db()->prepare('SELECT id,title,stars FROM topics WHERE id=? AND is_active=1');
    $st->execute([$topicId]);
    $topic = $st->fetch();
    if (!$topic) out(['error' => 'กรุณาเลือกหัวข้อความดี'], 422);

    $detail = trim((string)($_POST['detail'] ?? ''));
    $date = (string)($_POST['done_date'] ?? '');
    if ($detail === '' || mb_strlen($detail) > 2000) out(['error' => 'กรุณากรอกรายละเอียด (ไม่เกิน 2000 ตัวอักษร)'], 422);
    $dt = DateTime::createFromFormat('!Y-m-d', $date);
    if (!$dt || $dt->format('Y-m-d') !== $date || $dt > new DateTime('today')) out(['error' => 'วันที่ไม่ถูกต้อง'], 422);

    $image = $row['image'];
    if (!empty($_FILES['image']['name']) && $_FILES['image']['error'] !== UPLOAD_ERR_NO_FILE) {
        $f = $_FILES['image'];
        if ($f['error'] !== UPLOAD_ERR_OK || $f['size'] > MAX_UPLOAD_BYTES) out(['error' => 'ไม่สามารถอัปโหลดภาพหลักฐานได้'], 422);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
        $ext = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'][$mime] ?? null;
        if (!$ext) out(['error' => 'รองรับเฉพาะ JPG, PNG, WebP'], 422);
        $newImg = bin2hex(random_bytes(12)) . '.' . $ext;
        if (!move_uploaded_file($f['tmp_name'], __DIR__ . '/uploads/' . $newImg)) out(['error' => 'อัปโหลดรูปไม่สำเร็จ'], 500);
        if (!empty($image)) {
            $old = __DIR__ . '/uploads/' . $image;
            if (is_file($old)) @unlink($old);
        }
        $image = $newImg;
    }
    if (empty($image)) out(['error' => 'กรุณาแนบภาพหลักฐานการทำความดี'], 422);

    $s = db()->prepare("UPDATE deeds SET topic_id=?,title=?,detail=?,done_date=?,image=?,expected_stars=?,status='pending',score=0 WHERE id=? AND user_id=?");
    $s->execute([$topic['id'], $topic['title'], $detail, $date, $image, max(1, (int)$topic['stars']), $id, $u['id']]);
    out(['ok' => true]);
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
    $my = ['rank' => null, 'approved' => 0, 'stars' => 0];
    $u = current_user();
    if ($u && (int)$u['id'] > 0) {
        $my['stars'] = (int)$u['total_score'];
        $s1 = db()->prepare("SELECT COUNT(*) FROM deeds WHERE user_id=? AND status='approved'");
        $s1->execute([$u['id']]);
        $my['approved'] = (int)$s1->fetchColumn();
        if ($my['stars'] > 0) {
            $s2 = db()->prepare("SELECT COUNT(*) + 1 FROM users WHERE total_score > ?");
            $s2->execute([$my['stars']]);
            $my['rank'] = (int)$s2->fetchColumn();
        }
    }
    out(['board' => db()->query($sql)->fetchAll(), 'stats' => $stats, 'my' => $my]);
}

case 'admin_list': {
    need_admin();
    $s = db()->query("SELECT d.id,d.topic_id,d.title,d.detail,d.done_date,d.image,d.status,d.score,d.expected_stars,d.admin_comment,d.created_at,
        COALESCE(t.is_special,0) AS is_special,
        u.prefix AS user_prefix,u.name AS user_name,u.email AS user_email,u.student_id,u.class_level,u.department,u.phone
        FROM deeds d JOIN users u ON u.id=d.user_id LEFT JOIN topics t ON t.id=d.topic_id
        ORDER BY FIELD(d.status,'pending','revision','approved','rejected'), d.id DESC LIMIT 200");
    out(['deeds' => $s->fetchAll()]);
}

case 'review': {
    $a = need_admin();
    $id = (int)($in['id'] ?? 0);
    $status = $in['status'] ?? '';
    $comment = mb_substr(trim((string)($in['comment'] ?? '')), 0, 300);
    if (!in_array($status, ['approved', 'revision', 'rejected'], true)) out(['error' => 'สถานะไม่ถูกต้อง'], 422);
    if ($status === 'revision' && $comment === '') out(['error' => 'กรุณาระบุหมายเหตุสิ่งที่ต้องแก้ไข'], 422);

    $pdo = db();
    $pdo->beginTransaction();
    $s = $pdo->prepare('SELECT user_id,expected_stars FROM deeds WHERE id=? FOR UPDATE');
    $s->execute([$id]);
    $row = $s->fetch();
    if (!$row) { $pdo->rollBack(); out(['error' => 'ไม่พบรายการ'], 404); }
    $uid = (int)$row['user_id'];
    $stars = $status === 'approved' ? max(1, (int)$row['expected_stars']) : 0;

    $pdo->prepare('UPDATE deeds SET status=?,score=?,admin_comment=?,reviewed_by=?,reviewed_at=NOW() WHERE id=?')
        ->execute([$status, $stars, $comment, $a['id'], $id]);
    $pdo->prepare("UPDATE users SET total_score=(SELECT COALESCE(SUM(score),0) FROM deeds WHERE user_id=? AND status='approved') WHERE id=?")
        ->execute([$uid, $uid]);
    $pdo->commit();
    out(['ok' => true, 'stars' => $stars]);
}

case 'admin_topics': {
    need_admin();
    $s = db()->query('SELECT id,title,stars,is_special,is_active,cert_theme,cert_text,sort_order FROM topics ORDER BY is_special DESC, is_active DESC, sort_order ASC, id ASC');
    out(['topics' => $s->fetchAll()]);
}

case 'admin_topic_save': {
    need_admin();
    $id = (int)($in['id'] ?? 0);
    $title = trim((string)($in['title'] ?? ''));
    $stars = (int)($in['stars'] ?? 1);
    $isSpecial = !empty($in['is_special']) ? 1 : 0;
    $certTheme = (string)($in['cert_theme'] ?? 'maroon');
    if (!in_array($certTheme, ['maroon', 'blue', 'gold', 'green'], true)) $certTheme = 'maroon';
    $certText = mb_substr(trim((string)($in['cert_text'] ?? '')), 0, 500);
    if ($title === '' || mb_strlen($title) > 150) out(['error' => 'กรุณากรอกชื่อหัวข้อหรือกิจกรรม (ไม่เกิน 150 ตัวอักษร)'], 422);
    if ($stars < 1 || $stars > 100) out(['error' => 'จำนวนดาวต้องอยู่ระหว่าง 1–100 ดวง'], 422);

    if ($id > 0) {
        $s = db()->prepare('UPDATE topics SET title=?,stars=?,is_special=?,cert_theme=?,cert_text=? WHERE id=?');
        $s->execute([$title, $stars, $isSpecial, $certTheme, $certText, $id]);
    } else {
        $maxOrder = (int)db()->query('SELECT COALESCE(MAX(sort_order),0) FROM topics')->fetchColumn();
        $s = db()->prepare('INSERT INTO topics (title,stars,is_special,is_active,cert_theme,cert_text,sort_order) VALUES (?,?,?,1,?,?,?)');
        $s->execute([$title, $stars, $isSpecial, $certTheme, $certText, $maxOrder + 1]);
    }
    out(['ok' => true]);
}

case 'admin_topic_toggle': {
    need_admin();
    $id = (int)($in['id'] ?? 0);
    $active = !empty($in['is_active']) ? 1 : 0;
    $s = db()->prepare('UPDATE topics SET is_active=? WHERE id=?');
    $s->execute([$active, $id]);
    out(['ok' => true]);
}

case 'admin_topic_delete': {
    need_admin();
    $id = (int)($in['id'] ?? 0);
    $s = db()->prepare('DELETE FROM topics WHERE id=?');
    $s->execute([$id]);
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
