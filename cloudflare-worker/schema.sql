-- ============================================================================
-- منظومة طلبة الدراسات الأولية - جامعة الكوفة
-- Cloudflare D1 Database Schema (Multi-Tenant, Strict Isolation, High Speed)
-- ============================================================================

-- 1. جدول الكليات (Tenants)
CREATE TABLE IF NOT EXISTS colleges (
  tenant_id TEXT PRIMARY KEY,
  college_name TEXT NOT NULL DEFAULT '',
  university_name TEXT NOT NULL DEFAULT '',
  spreadsheet_id TEXT NOT NULL DEFAULT '',
  logo_url TEXT NOT NULL DEFAULT '',
  output_folder_id TEXT NOT NULL DEFAULT '',
  dean_name TEXT NOT NULL DEFAULT '',
  registrar_name TEXT NOT NULL DEFAULT '',
  has_evening_study INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);

-- 2. جدول حسابات المستخدمين
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY,
  password TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'editor',
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_users_tenant ON users (tenant_id);

-- 3. جدول قوالب وثائق التخرج لكل كلية
CREATE TABLE IF NOT EXISTS templates (
  tenant_id TEXT NOT NULL,
  cert_type TEXT NOT NULL,
  doc_id_male TEXT NOT NULL DEFAULT '',
  doc_id_female TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, cert_type)
);

-- 4. جدول الطلبة الخريجين (معزول لكل كلية وسنة دراسية)
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  year_label TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  seq TEXT NOT NULL DEFAULT '',
  full_name TEXT NOT NULL DEFAULT '',
  attempt TEXT NOT NULL DEFAULT '',
  gpa TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  admin_order_date TEXT NOT NULL DEFAULT '',
  uni_order_num TEXT NOT NULL DEFAULT '',
  uni_order_date TEXT NOT NULL DEFAULT '',
  grad_year TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '',
  study_type TEXT NOT NULL DEFAULT '',
  total_count TEXT NOT NULL DEFAULT '',
  first_gpa TEXT NOT NULL DEFAULT '',
  extra_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_students_tenant_year ON students (tenant_id, year_label);
CREATE INDEX IF NOT EXISTS idx_students_tenant_sheet ON students (tenant_id, sheet_name);
CREATE INDEX IF NOT EXISTS idx_students_tenant_dept ON students (tenant_id, year_label, department);
CREATE INDEX IF NOT EXISTS idx_students_tenant_name ON students (tenant_id, full_name);

-- 5. جدول عدادات تصدير التأييدات لكل كلية
CREATE TABLE IF NOT EXISTS export_counters (
  tenant_id TEXT PRIMARY KEY,
  general INTEGER NOT NULL DEFAULT 0,
  service INTEGER NOT NULL DEFAULT 0,
  postgrad INTEGER NOT NULL DEFAULT 0
);

-- 6. جدول سجل العمليات (Audit Logs)
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  student_id TEXT NOT NULL DEFAULT '',
  student_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_logs_tenant_id ON logs (tenant_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_logs_id ON logs (id DESC);

-- 7. جدول الجلسات الملغاة (Revoked HMAC Tokens)
CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

-- 8. جدول الحماية من محاولات الدخول المتكررة (IP Rate Limiting)
CREATE TABLE IF NOT EXISTS login_rate_limits (
  ip_hash TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
