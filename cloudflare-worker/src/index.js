/**
 * ============================================================================
 * منظومة طلبة الدراسات الأولية - جامعة الكوفة
 * Cloudflare Worker + D1 Backend (High Concurrency, Zero Cold Start, Strict Isolation)
 * ============================================================================
 */

const YEAR_SHEET_PATTERN = /^year\s*(\d{4})\s*[-–_]\s*(\d{4})$/i;

const YEAR_TABLE_COLUMNS = [
  'التسلسل',
  'الاسم الرباعي',
  'الدور',
  'المعدل',
  'القسم',
  'تاريخ الامر الإداري',
  'الامر الجامعي',
  'تاريخ الامر الجامعي',
  'سنة التخرج',
  'الجنس',
  'نوع الدراسة',
  'العدد_الكلي',
  'معدل_الاول'
];

const DEFAULT_TEMPLATES = {
  general: {
    useGoogleDocs: true,
    docId_male: '1JnftmR3qosuLnVY09su7HdOOgh0tbI3P-PRo5Crs1n4',
    docId_female: '1yQdILHor8QUbzUuZq5KotXFBQ_MAjvvJRhd5wRYnQsk',
    label: 'تأييد تخرج عام'
  },
  service: {
    useGoogleDocs: true,
    docId_male: '1QfHSMP8yvFM5XHNgo-UtPGXMVmagJdAh3sXvQTHM0lA',
    docId_female: '1dbcrIXMfNiYhckBU8zVbX-_cg_N4mevzWf4kBnvKbMo',
    label: 'تأييد تخرج - مجلس الخدمة'
  },
  postgrad: {
    useGoogleDocs: true,
    docId_male: '1PEfaDOpXbpSmLu8dV0c2UZOw5uvrbYVUNoEBz0gWe7o',
    docId_female: '1XQTCF5xu04KMuyW1eh4nTYcf9vUMHFg17QflBEd7n2o',
    label: 'تأييد تخرج - دراسات عليا'
  }
};

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 ساعات
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 120 * 1000; // دقيقتان
const LOGS_MAX_ENTRIES = 5000;

export default {
  async fetch(request, env) {
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    try {
      const url = new URL(request.url);
      let action = url.searchParams.get('action') || '';
      let token = url.searchParams.get('token') || '';
      let payload = {};

      if (request.method === 'GET') {
        if (!action || action === 'version') {
          return jsonResponse({
            ok: true,
            version: '2.0.0-cloudflare',
            service: 'UOK Undergraduate System API (Cloudflare D1)',
            status: 'active'
          }, 200, corsHeaders);
        }
        const rawPayload = url.searchParams.get('payload');
        if (rawPayload) {
          payload = safeJsonParse(rawPayload, {});
        }
      } else if (request.method === 'POST') {
        const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
        const rawBody = await request.text();

        if (rawBody.length > 8 * 1024 * 1024) {
          return jsonResponse({ error: 'حجم الطلب يتجاوز الحد المسموح.' }, 413, corsHeaders);
        }

        if (contentType.includes('application/json')) {
          const parsed = safeJsonParse(rawBody, {});
          action = String(parsed.action || action || '').trim();
          token = String(parsed.token || token || '').trim();
          payload = (parsed.payload && typeof parsed.payload === 'object') ? parsed.payload : {};
        } else {
          const params = new URLSearchParams(rawBody);
          action = String(params.get('action') || action || '').trim();
          token = String(params.get('token') || token || '').trim();
          const rawPayload = params.get('payload');
          if (rawPayload) {
            payload = safeJsonParse(rawPayload, {});
          }
        }
      } else {
        return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
      }

      // دعم Authorization: Bearer <token> أيضاً
      const authHeader = request.headers.get('Authorization') || '';
      if (!token && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      }

      let result;
      switch (action) {
        case 'version':
          result = {
            ok: true,
            version: '2.0.0-cloudflare',
            service: 'UOK Undergraduate System API (Cloudflare D1)',
            status: 'active'
          };
          break;
        case 'login':
          result = await handleLogin(request, env, payload);
          break;
        case 'logout':
          result = await handleLogout(request, env, token);
          break;
        case 'getYearSheets':
          result = await handleGetYearSheets(env, token);
          break;
        case 'getAllStudents':
          result = await handleGetAllStudents(env, token);
          break;
        case 'exportPDF':
          result = await handleExportPDF(request, env, payload, token);
          break;
        case 'getLogs':
          result = await handleGetLogs(env, token);
          break;
        case 'clearLogs':
          result = await handleClearLogs(request, env, token);
          break;
        case 'getSettings':
          result = await handleGetSettings(env, token);
          break;
        case 'saveSettings':
          result = await handleSaveSettings(request, env, payload, token);
          break;
        case 'getCollegesList':
          result = await handleGetCollegesList(env, token);
          break;
        case 'saveCollege':
          result = await handleSaveCollege(request, env, payload, token);
          break;
        case 'getUsersList':
          result = await handleGetUsersList(env, token);
          break;
        case 'saveUser':
          result = await handleSaveUser(request, env, payload, token);
          break;
        case 'getYearDepartments':
          result = await handleGetYearDepartments(env, payload, token);
          break;
        case 'importYearData':
          result = await handleImportYearData(request, env, payload, token);
          break;
        case 'deleteYearSheet':
          result = await handleDeleteYearSheet(request, env, payload, token);
          break;
        case 'setupNewTenant':
          result = await handleSetupNewTenant(request, env, payload, token);
          break;
        case 'getGlobalAnalytics':
          result = await handleGetGlobalAnalytics(env, token);
          break;
        default:
          return jsonResponse({ error: 'إجراء غير معروف: ' + action }, 400, corsHeaders);
      }

      return jsonResponse(result, 200, corsHeaders);
    } catch (err) {
      return jsonResponse({ error: String((err && err.message) || err || 'خطأ داخلي في الخادم') }, 500, corsHeaders);
    }
  }
};

/* ============================================================================
 * 1. المصادقة وحماية الدخول (HMAC-SHA256 + IP Rate Limiting)
 * ============================================================================ */

async function checkRateLimit(env, key, now) {
  const rateRow = await env.DB.prepare(
    'SELECT fail_count, locked_until FROM login_rate_limits WHERE ip_hash = ?'
  ).bind(key).first();
  if (rateRow && Number(rateRow.locked_until) > now) {
    return { blocked: true, rateRow };
  }
  return { blocked: false, rateRow };
}

async function recordRateLimitFailure(env, key, rateRow, now) {
  const nextFails = (rateRow && Number(rateRow.locked_until) <= now ? Number(rateRow.fail_count) : 0) + 1;
  const lockedUntil = nextFails >= MAX_LOGIN_ATTEMPTS ? now + LOCKOUT_MS : 0;
  await env.DB.prepare(
    `INSERT INTO login_rate_limits (ip_hash, fail_count, locked_until)
     VALUES (?, ?, ?)
     ON CONFLICT(ip_hash) DO UPDATE SET fail_count = excluded.fail_count, locked_until = excluded.locked_until`
  ).bind(key, lockedUntil ? 0 : nextFails, lockedUntil).run();
}

async function clearRateLimit(env, key) {
  await env.DB.prepare('DELETE FROM login_rate_limits WHERE ip_hash = ?').bind(key).run();
}

async function handleLogin(request, env, payload) {
  if (!env.HMAC_SECRET) {
    return { success: false, error: 'إعدادات الأمان في الخادم غير مكتملة (HMAC_SECRET).' };
  }

  if (!payload || !payload.username || !payload.password) {
    return { success: false, error: 'يرجى إدخال اسم المستخدم وكلمة المرور' };
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ipHash = await sha256Hex((ip || 'unknown') + env.HMAC_SECRET);
  const now = Date.now();

  const { blocked, rateRow } = await checkRateLimit(env, ipHash, now);
  if (blocked) {
    return {
      success: false,
      error: 'تم تعليق محاولات الدخول مؤقتاً بسبب تكرار البيانات الخاطئة. يرجى الانتظار دقيقتين.'
    };
  }

  const u = String(payload.username).trim();
  const p = String(payload.password).trim();

  const userRow = await env.DB.prepare(
    'SELECT username, password, tenant_id, role FROM users WHERE username = ?'
  ).bind(u).first();

  if (!userRow || !constantTimeEquals(p, String(userRow.password || '').trim())) {
    await recordRateLimitFailure(env, ipHash, rateRow, now);
    await addLog(env, '', u || '(فارغ)', 'محاولة دخول فاشلة', '', '', 'بيانات غير صحيحة', ip);
    return { success: false, error: 'اسم المستخدم أو كلمة المرور غير صحيحة' };
  }

  let role = String(userRow.role || 'editor').trim();
  if (u === 'admin' && role !== 'superadmin') {
    role = 'superadmin';
    await env.DB.prepare('UPDATE users SET role = ? WHERE username = ?').bind('superadmin', u).run();
  }

  const tenantId = String(userRow.tenant_id || '').trim().toLowerCase();
  const collegeInfo = await getCollegeInfo(env, tenantId);

  if (!collegeInfo && role !== 'superadmin') {
    return { success: false, error: 'لم يتم تهيئة إعدادات الكلية التابعة لهذا الحساب.' };
  }

  await clearRateLimit(env, ipHash);
  await env.DB.prepare('DELETE FROM revoked_tokens WHERE expires_at < ?').bind(now).run();
  await env.DB.prepare('DELETE FROM login_rate_limits WHERE locked_until > 0 AND locked_until < ?').bind(now).run();

  const collegeName = collegeInfo ? collegeInfo.collegeName : 'المدير العام';
  const logoUrl = collegeInfo ? collegeInfo.logoUrl : '';

  const token = await createSessionToken(env, {
    username: userRow.username,
    role,
    tenantId,
    collegeName,
    logoUrl
  });

  await addLog(env, tenantId, userRow.username, 'تسجيل دخول', '', '', 'دور: ' + role, ip);

  return {
    success: true,
    token,
    username: userRow.username,
    role,
    tenantId,
    collegeName,
    logoUrl
  };
}

async function handleLogout(request, env, token) {
  const userData = await verifySessionToken(env, token);
  if (userData) {
    const ip = request.headers.get('CF-Connecting-IP') || '';
    await addLog(env, userData.tenantId, userData.username, 'تسجيل خروج', '', '', '', ip);
    if (userData.jti) {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)'
      ).bind(userData.jti, userData.exp || (Date.now() + SESSION_TTL_MS)).run();
    }
  }
  return { success: true };
}

/* ============================================================================
 * 2. بيانات الطلبة والسنوات الدراسية (Students & Years)
 * ============================================================================ */

async function handleGetYearSheets(env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح — يرجى تسجيل الدخول' };

  const college = await getCollegeInfo(env, userData.tenantId);
  if (!college) {
    if (userData.role === 'superadmin') return { years: [] };
    return { error: 'لم يتم العثور على قاعدة بيانات الطلاب الخاصة بكليتك (' + userData.tenantId + ')' };
  }

  const res = await env.DB.prepare(
    'SELECT DISTINCT sheet_name, year_label FROM students WHERE tenant_id = ?'
  ).bind(college.tenantId).all();

  const years = [];
  for (const row of (res.results || [])) {
    const name = String(row.sheet_name || ('year ' + row.year_label));
    const match = name.match(YEAR_SHEET_PATTERN);
    if (match) {
      years.push({
        name,
        label: row.year_label || name.replace(/^year\s*/i, '').trim(),
        startYear: parseInt(match[1], 10),
        endYear: parseInt(match[2], 10)
      });
    }
  }

  years.sort((a, b) => b.startYear - a.startYear);
  return { years };
}

async function handleGetAllStudents(env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح — يرجى تسجيل الدخول' };

  const college = await getCollegeInfo(env, userData.tenantId);
  if (!college) {
    if (userData.role === 'superadmin') {
      return {
        students: [],
        columns: YEAR_TABLE_COLUMNS,
        yearSheets: [],
        sheetColumns: {},
        meta: {}
      };
    }
    return { error: 'لم يتم العثور على قاعدة بيانات الطلاب الخاصة بكليتك (' + userData.tenantId + ')' };
  }

  const res = await env.DB.prepare(
    `SELECT id, year_label, sheet_name, seq, full_name, attempt, gpa, department,
            admin_order_date, uni_order_num, uni_order_date, grad_year, gender,
            study_type, total_count, first_gpa, extra_json
     FROM students
     WHERE tenant_id = ?
     ORDER BY year_label DESC, id ASC`
  ).bind(college.tenantId).all();

  const rows = res.results || [];
  const allStudents = [];
  const yearMap = new Map();
  const sheetColumns = {};

  for (const r of rows) {
    const sheetName = r.sheet_name || ('year ' + r.year_label);
    const yearLabel = r.year_label || sheetName.replace(/^year\s*/i, '').trim();

    if (!sheetColumns[sheetName]) {
      sheetColumns[sheetName] = YEAR_TABLE_COLUMNS.slice();
    }

    const extra = safeJsonParse(r.extra_json, {});
    const resolvedStudyType = normalizeStudyType(
      r.study_type || extra['نوع الدراسة'] || extra['نوع الدراسه'] || ''
    );
    const studentObj = {
      'التسلسل': r.seq,
      'الاسم الرباعي': r.full_name,
      'الدور': r.attempt,
      'المعدل': r.gpa,
      'القسم': r.department,
      'تاريخ الامر الإداري': r.admin_order_date,
      'الامر الجامعي': r.uni_order_num,
      'تاريخ الامر الجامعي': r.uni_order_date,
      'سنة التخرج': r.grad_year,
      'الجنس': r.gender,
      'نوع الدراسة': resolvedStudyType,
      'العدد_الكلي': r.total_count,
      'معدل_الاول': r.first_gpa
    };

    if (extra && typeof extra === 'object') {
      for (const [k, v] of Object.entries(extra)) {
        if (k && k !== 'نوع الدراسه' && !(k in studentObj)) {
          studentObj[k] = v;
          if (!sheetColumns[sheetName].includes(k)) {
            sheetColumns[sheetName].push(k);
          }
        }
      }
    }

    studentObj._row = r.id;
    studentObj._sheet = sheetName;
    studentObj._yearLabel = yearLabel;
    studentObj._name = r.full_name;
    studentObj._id = r.seq;

    allStudents.push(studentObj);

    if (!yearMap.has(sheetName)) {
      const m = sheetName.match(YEAR_SHEET_PATTERN) || yearLabel.match(/(\d{4})[-–_](\d{4})/);
      yearMap.set(sheetName, {
        sheetName,
        label: yearLabel,
        yearStart: m ? parseInt(m[1], 10) : 0,
        yearEnd: m ? parseInt(m[2], 10) : 0,
        count: 0
      });
    }
    yearMap.get(sheetName).count++;
  }

  const yearSheets = Array.from(yearMap.values()).sort((a, b) => b.yearStart - a.yearStart);

  return {
    students: allStudents,
    columns: YEAR_TABLE_COLUMNS,
    yearSheets,
    sheetColumns,
    meta: {
      nameColumn: 'الاسم الرباعي',
      idColumn: 'التسلسل',
      sheetColumns
    }
  };
}

async function handleGetYearDepartments(env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح' };

  const yearLabel = normalizeYearLabel(payload && payload.yearLabel);
  if (!yearLabel) return { exists: false, departments: [] };

  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM students WHERE tenant_id = ? AND year_label = ?'
  ).bind(userData.tenantId, yearLabel).first();

  if (!countRow || Number(countRow.cnt) === 0) {
    return { exists: false, departments: [] };
  }

  const res = await env.DB.prepare(
    `SELECT DISTINCT department FROM students
     WHERE tenant_id = ? AND year_label = ? AND TRIM(department) != ''
     ORDER BY department ASC`
  ).bind(userData.tenantId, yearLabel).all();

  const departments = (res.results || []).map(r => String(r.department || '').trim()).filter(Boolean);
  return { exists: true, departments };
}

async function handleImportYearData(request, env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح' };
  if (userData.role !== 'admin' && userData.role !== 'superadmin') {
    return { error: 'لا تمتلك الصلاحية لاستيراد البيانات' };
  }

  const rawYear = String((payload && payload.yearLabel) || '').trim();
  if (!rawYear.match(/^\d{4}[-–_]\d{4}$/)) {
    return { error: 'صيغة السنة غير صحيحة، يجب أن تكون مثل 2025-2026' };
  }

  const yearLabel = normalizeYearLabel(rawYear);
  const sheetName = 'year ' + yearLabel;
  const headers = Array.isArray(payload.headers) ? payload.headers.map(h => String(h || '').trim()) : [];
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const mode = String(payload.mode || 'merge').trim();
  const tenantId = userData.tenantId;

  const college = await getCollegeInfo(env, tenantId);
  if (!college) {
    return { error: 'لم يتم العثور على إعدادات الكلية التابعة لحسابك (' + tenantId + ')' };
  }

  if (mode === 'overwrite') {
    await env.DB.prepare(
      'DELETE FROM students WHERE tenant_id = ? AND year_label = ?'
    ).bind(tenantId, yearLabel).run();
  } else if (mode === 'merge' && rows.length > 0) {
    const deptIdx = headers.indexOf('القسم');
    if (deptIdx !== -1) {
      const uploadedCleanDepts = new Set();
      for (const r of rows) {
        const d = String((r && r[deptIdx]) || '').trim();
        if (d) uploadedCleanDepts.add(cleanDeptName(d));
      }

      if (uploadedCleanDepts.size > 0) {
        const existingDeptsRes = await env.DB.prepare(
          'SELECT DISTINCT department FROM students WHERE tenant_id = ? AND year_label = ?'
        ).bind(tenantId, yearLabel).all();

        const deptsToDelete = [];
        for (const er of (existingDeptsRes.results || [])) {
          const origDept = String(er.department || '');
          if (uploadedCleanDepts.has(cleanDeptName(origDept))) {
            deptsToDelete.push(origDept);
          }
        }

        if (deptsToDelete.length > 0) {
          const delStmts = deptsToDelete.map(d =>
            env.DB.prepare(
              'DELETE FROM students WHERE tenant_id = ? AND year_label = ? AND department = ?'
            ).bind(tenantId, yearLabel, d)
          );
          await runInBatches(env, delStmts, 50);
        }
      }
    }
  }

  const nowStr = formatBaghdadTimestamp();
  const canonicalSet = new Set(YEAR_TABLE_COLUMNS);

  const colIndex = {};
  headers.forEach((h, idx) => {
    if (h) colIndex[h] = idx;
  });

  const getCell = (row, colName) => {
    const idx = colIndex[colName];
    if (idx === undefined || row[idx] === undefined || row[idx] === null) return '';
    return String(row[idx]).trim();
  };

  const insertStmts = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const isAllEmpty = row.every(c => c === null || c === undefined || String(c).trim() === '');
    if (isAllEmpty) continue;

    const seq = getCell(row, 'التسلسل');
    const fullName = getCell(row, 'الاسم الرباعي');
    const attempt = getCell(row, 'الدور');
    const gpa = getCell(row, 'المعدل');
    const department = getCell(row, 'القسم');
    const adminDate = normalizeDateValue(getCell(row, 'تاريخ الامر الإداري') || getCell(row, 'تاريخ الامر الاداري'));
    const uniOrderNum = getCell(row, 'الامر الجامعي') || getCell(row, 'الأمر الجامعي');
    const uniDate = normalizeDateValue(getCell(row, 'تاريخ الامر الجامعي') || getCell(row, 'تاريخ الأمر الجامعي'));
    const gradYear = getCell(row, 'سنة التخرج') || yearLabel;
    const gender = getCell(row, 'الجنس');
    const studyType = normalizeStudyType(
      getCell(row, 'نوع الدراسة') || getCell(row, 'نوع الدراسه') || getCell(row, 'الدراسة') || getCell(row, 'الدراسه')
    );
    const totalCount = getCell(row, 'العدد_الكلي') || getCell(row, 'مجموع التسلسل');
    const firstGpa = getCell(row, 'معدل_الاول') || getCell(row, 'معدل الاول');

    const extraObj = {};
    headers.forEach((h, idx) => {
      if (
        h &&
        !canonicalSet.has(h) &&
        h !== 'نوع الدراسه' &&
        row[idx] !== undefined &&
        row[idx] !== null &&
        String(row[idx]).trim() !== ''
      ) {
        extraObj[h] = String(row[idx]).trim();
      }
    });

    insertStmts.push(
      env.DB.prepare(
        `INSERT INTO students (
          tenant_id, year_label, sheet_name, seq, full_name, attempt, gpa, department,
          admin_order_date, uni_order_num, uni_order_date, grad_year, gender, study_type,
          total_count, first_gpa, extra_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        tenantId, yearLabel, sheetName, seq, fullName, attempt, gpa, department,
        adminDate, uniOrderNum, uniDate, gradYear, gender, studyType,
        totalCount, firstGpa, JSON.stringify(extraObj), nowStr
      )
    );
  }

  if (insertStmts.length > 0) {
    await runInBatches(env, insertStmts, 80);
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  await addLog(
    env,
    tenantId,
    userData.username,
    'استيراد سنة دراسية',
    '',
    '',
    'السنة: ' + yearLabel + '، الطلاب: ' + insertStmts.length + '، النمط: ' + mode,
    ip
  );

  return { success: true, count: insertStmts.length };
}

async function handleDeleteYearSheet(request, env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح' };
  if (userData.role !== 'admin' && userData.role !== 'superadmin') {
    return { error: 'لا تمتلك الصلاحية لحذف سنة دراسية' };
  }

  const sheetName = String((payload && payload.sheetName) || '').trim();
  const match = sheetName.match(YEAR_SHEET_PATTERN);
  if (!match) {
    return { error: 'اسم السنة غير صحيح أو غير مطابق للنمط المطلوب' };
  }

  const yearLabel = match[1] + '-' + match[2];
  const delRes = await env.DB.prepare(
    'DELETE FROM students WHERE tenant_id = ? AND (sheet_name = ? OR year_label = ?)'
  ).bind(userData.tenantId, sheetName, yearLabel).run();

  const deleted = (delRes && delRes.meta && delRes.meta.changes) || 0;
  if (deleted === 0) {
    return { error: 'السنة المطلوبة غير موجودة في قاعدة البيانات' };
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  await addLog(env, userData.tenantId, userData.username, 'حذف سنة دراسية بالكامل', '', '', 'الورقة: ' + sheetName + ' (حُذف ' + deleted + ' سجل)', ip);
  return { success: true, deleted };
}

/* ============================================================================
 * 3. تصدير تأييد التخرج PDF عبر جسر قوالب Google Docs الآمن
 * ============================================================================ */

async function handleExportPDF(request, env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح — يرجى تسجيل الدخول' };

  if (!payload || !payload.exportType || !payload.studentData) {
    return { error: 'بيانات غير كاملة للتصدير' };
  }

  const exportType = String(payload.exportType).trim();
  const studentData = payload.studentData;
  const defaultTemplate = DEFAULT_TEMPLATES[exportType];
  if (!defaultTemplate) {
    return { error: 'نوع التصدير غير معروف: ' + exportType };
  }

  const collegeInfo = (await getCollegeInfo(env, userData.tenantId)) || {
    tenantId: userData.tenantId,
    collegeName: userData.collegeName || '',
    universityName: 'جامعة الكوفة',
    logoUrl: userData.logoUrl || '',
    outputFolderId: '',
    deanName: '',
    registrarName: '',
    hasEveningStudy: false
  };

  const tenantTemplates = await getTenantTemplates(env, userData.tenantId);
  const template = tenantTemplates[exportType] || defaultTemplate;
  const gender = detectGender(studentData);
  const docId = (gender === 'female' ? template.docId_female : template.docId_male) ||
                (gender === 'female' ? defaultTemplate.docId_female : defaultTemplate.docId_male);

  if (!docId) {
    return { error: 'قالب Google Docs غير محدد للجنس: ' + gender };
  }

  const studentName = String(studentData['الاسم الرباعي'] || studentData['الاسم'] || studentData._name || 'طالب').trim();
  const studentId = String(studentData['رقم الطالب'] || studentData['التسلسل'] || studentData._id || '').trim();
  const ip = request.headers.get('CF-Connecting-IP') || '';

  if (!env.GAS_PDF_BRIDGE_URL || !env.PDF_BRIDGE_SECRET) {
    return { error: 'إعدادات جسر تصدير PDF غير مكتملة في الخادم.' };
  }

  try {
    const bridgeParams = new URLSearchParams();
    bridgeParams.append('payload', JSON.stringify({
      bridgeSecret: env.PDF_BRIDGE_SECRET,
      docId,
      label: template.label || defaultTemplate.label,
      outputFolderId: collegeInfo.outputFolderId || '',
      gender,
      studentData,
      collegeInfo
    }));

    const bridgeResp = await fetch(env.GAS_PDF_BRIDGE_URL + '?action=renderDocPDF', {
      method: 'POST',
      body: bridgeParams,
      redirect: 'follow'
    });

    if (!bridgeResp.ok) {
      throw new Error('استجابة غير صالحة من خدمة تصدير المستندات (HTTP ' + bridgeResp.status + ')');
    }

    const resultText = await bridgeResp.text();
    const result = safeJsonParse(resultText, null);
    if (!result || result.error || !result.success) {
      throw new Error((result && result.error) || 'تعذر إنشاء ملف PDF من القالب');
    }

    await incrementExportCounter(env, userData.tenantId, exportType);
    await addLog(
      env,
      userData.tenantId,
      userData.username,
      'تصدير ' + (template.label || defaultTemplate.label) + ' (' + (gender === 'female' ? 'أنثى' : 'ذكر') + ')',
      studentId,
      studentName,
      'تم بنجاح',
      ip
    );

    return {
      success: true,
      url: result.url,
      downloadUrl: result.downloadUrl,
      fileName: result.fileName,
      fileId: result.fileId
    };
  } catch (err) {
    const msg = String((err && err.message) || err);
    await addLog(
      env,
      userData.tenantId,
      userData.username,
      'فشل تصدير ' + (template.label || defaultTemplate.label),
      studentId,
      studentName,
      msg,
      ip
    );
    return { error: msg };
  }
}

async function incrementExportCounter(env, tenantId, exportType) {
  const tid = String(tenantId || 'unknown').trim().toLowerCase();
  const incG = exportType === 'general' ? 1 : 0;
  const incS = exportType === 'service' ? 1 : 0;
  const incP = exportType === 'postgrad' ? 1 : 0;

  await env.DB.prepare(
    `INSERT INTO export_counters (tenant_id, general, service, postgrad)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       general = export_counters.general + excluded.general,
       service = export_counters.service + excluded.service,
       postgrad = export_counters.postgrad + excluded.postgrad`
  ).bind(tid, incG, incS, incP).run();
}

/* ============================================================================
 * 4. السجلات (Audit Logs)
 * ============================================================================ */

async function addLog(env, tenantId, username, action, studentId, studentName, notes, ip) {
  try {
    const createdAt = formatBaghdadTimestamp();
    await env.DB.prepare(
      `INSERT INTO logs (tenant_id, created_at, username, action, student_id, student_name, notes, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      String(tenantId || '').trim().toLowerCase(),
      createdAt,
      String(username || ''),
      String(action || ''),
      String(studentId || ''),
      String(studentName || ''),
      String(notes || ''),
      String(ip || '')
    ).run();
  } catch (e) {
    // لا نوقف العملية الأساسية عند فشل التسجيل
  }
}

async function handleGetLogs(env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح — يرجى تسجيل الدخول' };
  if (userData.role !== 'admin' && userData.role !== 'superadmin') {
    return { error: 'ليس لديك صلاحية لعرض السجلات' };
  }

  let res;
  if (userData.role === 'superadmin') {
    res = await env.DB.prepare(
      `SELECT created_at, username, action, student_id, student_name, notes, ip
       FROM logs ORDER BY id DESC LIMIT ?`
    ).bind(LOGS_MAX_ENTRIES).all();
  } else {
    res = await env.DB.prepare(
      `SELECT created_at, username, action, student_id, student_name, notes, ip
       FROM logs WHERE tenant_id = ? ORDER BY id DESC LIMIT ?`
    ).bind(userData.tenantId, LOGS_MAX_ENTRIES).all();
  }

  const logs = (res.results || []).map(r => [
    r.created_at || '',
    r.username || '',
    r.action || '',
    r.student_id || '',
    r.student_name || '',
    r.notes || '',
    r.ip || ''
  ]);

  return { logs, total: logs.length };
}

async function handleClearLogs(request, env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح — يرجى تسجيل الدخول' };
  if (userData.role !== 'admin' && userData.role !== 'superadmin') {
    return { error: 'ليس لديك صلاحية مسح السجلات' };
  }

  if (userData.role === 'superadmin') {
    await env.DB.prepare('DELETE FROM logs').run();
  } else {
    await env.DB.prepare('DELETE FROM logs WHERE tenant_id = ?').bind(userData.tenantId).run();
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  await addLog(env, userData.tenantId, userData.username, 'مسح السجلات', '', '', 'تم مسح كل السجلات السابقة', ip);
  return { success: true };
}

/* ============================================================================
 * 5. إعدادات الكلية والقوالب (Settings)
 * ============================================================================ */

async function getCollegeInfo(env, tenantId) {
  const tid = String(tenantId || '').trim().toLowerCase();
  if (!tid) return null;

  const row = await env.DB.prepare(
    `SELECT tenant_id, college_name, university_name, spreadsheet_id,
            logo_url, output_folder_id, dean_name, registrar_name, has_evening_study
     FROM colleges WHERE tenant_id = ?`
  ).bind(tid).first();

  if (!row) return null;
  return {
    tenantId: row.tenant_id,
    collegeName: row.college_name || '',
    universityName: row.university_name || '',
    spreadsheetId: row.spreadsheet_id || ('Cloudflare D1 (' + row.tenant_id + ')'),
    logoUrl: row.logo_url || '',
    outputFolderId: row.output_folder_id || '',
    deanName: row.dean_name || '',
    registrarName: row.registrar_name || '',
    hasEveningStudy: Boolean(Number(row.has_evening_study || 0))
  };
}

async function getTenantTemplates(env, tenantId) {
  const tid = String(tenantId || '').trim().toLowerCase();
  const res = await env.DB.prepare(
    'SELECT cert_type, doc_id_male, doc_id_female FROM templates WHERE tenant_id = ?'
  ).bind(tid).all();

  const templates = {};
  for (const type of ['general', 'service', 'postgrad']) {
    templates[type] = Object.assign({}, DEFAULT_TEMPLATES[type]);
  }

  for (const row of (res.results || [])) {
    const type = String(row.cert_type || '').trim();
    if (templates[type]) {
      if (row.doc_id_male) templates[type].docId_male = row.doc_id_male;
      if (row.doc_id_female) templates[type].docId_female = row.doc_id_female;
    }
  }
  return templates;
}

async function handleGetSettings(env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح' };

  const college = await getCollegeInfo(env, userData.tenantId);
  const templates = await getTenantTemplates(env, userData.tenantId);

  return { success: true, college, templates };
}

async function handleSaveSettings(request, env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData) return { error: 'غير مصرح' };
  if (userData.role !== 'admin' && userData.role !== 'superadmin') {
    return { error: 'لا تمتلك الصلاحيات الكافية' };
  }

  const tenantId = userData.tenantId;
  const nowStr = formatBaghdadTimestamp();

  const existing = await getCollegeInfo(env, tenantId);
  if (existing) {
    let hasEveningVal = existing.hasEveningStudy ? 1 : 0;
    if (payload && payload.hasEveningStudy !== undefined && payload.hasEveningStudy !== null) {
      const raw = payload.hasEveningStudy;
      hasEveningVal = (raw === true || raw === 1 || raw === '1' || String(raw).trim().toLowerCase() === 'yes' || String(raw).trim() === 'نعم') ? 1 : 0;
    }

    await env.DB.prepare(
      `UPDATE colleges SET
         college_name = ?,
         university_name = ?,
         logo_url = ?,
         output_folder_id = ?,
         dean_name = ?,
         registrar_name = ?,
         has_evening_study = ?,
         updated_at = ?
       WHERE tenant_id = ?`
    ).bind(
      String((payload && payload.collegeName) || existing.collegeName).trim(),
      String((payload && payload.universityName) || existing.universityName).trim(),
      String((payload && payload.logoUrl) || '').trim(),
      String((payload && payload.outputFolderId) || '').trim(),
      String((payload && payload.deanName) || '').trim(),
      String((payload && payload.registrarName) || '').trim(),
      hasEveningVal,
      nowStr,
      tenantId
    ).run();
  }

  if (payload && payload.templates) {
    const stmts = [];
    for (const type of ['general', 'service', 'postgrad']) {
      const inp = payload.templates[type];
      if (inp && (inp.docId_male || inp.docId_female)) {
        const def = DEFAULT_TEMPLATES[type];
        stmts.push(
          env.DB.prepare(
            `INSERT INTO templates (tenant_id, cert_type, doc_id_male, doc_id_female)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(tenant_id, cert_type) DO UPDATE SET
               doc_id_male = COALESCE(NULLIF(excluded.doc_id_male, ''), templates.doc_id_male),
               doc_id_female = COALESCE(NULLIF(excluded.doc_id_female, ''), templates.doc_id_female)`
          ).bind(
            tenantId,
            type,
            String(inp.docId_male || def.docId_male).trim(),
            String(inp.docId_female || def.docId_female).trim()
          )
        );
      }
    }
    if (stmts.length > 0) await env.DB.batch(stmts);
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  await addLog(env, tenantId, userData.username, 'تعديل الإعدادات', '', '', 'تحديث بيانات الكلية والشعار والعميد والمسجل', ip);
  return { success: true };
}

/* ============================================================================
 * 6. صلاحيات المدير العام (Super Admin: الكليات، المستخدمون، التجهيز الشامل)
 * ============================================================================ */

async function handleGetCollegesList(env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData || userData.role !== 'superadmin') return { error: 'غير مصرح' };

  const res = await env.DB.prepare(
    `SELECT tenant_id, college_name, university_name, spreadsheet_id,
            logo_url, output_folder_id, dean_name, registrar_name
     FROM colleges ORDER BY tenant_id ASC`
  ).all();

  const colleges = (res.results || []).map(r => ({
    tenantId: r.tenant_id,
    collegeName: r.college_name || '',
    universityName: r.university_name || '',
    spreadsheetId: r.spreadsheet_id || ('Cloudflare D1 (' + r.tenant_id + ')'),
    logoUrl: r.logo_url || '',
    outputFolderId: r.output_folder_id || '',
    deanName: r.dean_name || '',
    registrarName: r.registrar_name || ''
  }));

  return { success: true, colleges };
}

async function handleSaveCollege(request, env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData || userData.role !== 'superadmin') return { error: 'غير مصرح' };

  const tenantId = String((payload && payload.tenantId) || '').trim().toLowerCase();
  if (!tenantId || !/^[a-z0-9_]+$/.test(tenantId)) {
    return { error: 'كود الكلية غير صالح' };
  }

  const nowStr = formatBaghdadTimestamp();
  const spreadsheetId = String((payload && payload.spreadsheetId) || '').trim() || ('Cloudflare D1 (' + tenantId + ')');

  await env.DB.prepare(
    `INSERT INTO colleges (
       tenant_id, college_name, university_name, spreadsheet_id,
       logo_url, output_folder_id, dean_name, registrar_name, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, '', '', ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       college_name = excluded.college_name,
       university_name = excluded.university_name,
       spreadsheet_id = COALESCE(NULLIF(excluded.spreadsheet_id, ''), colleges.spreadsheet_id),
       logo_url = COALESCE(NULLIF(excluded.logo_url, ''), colleges.logo_url),
       output_folder_id = COALESCE(NULLIF(excluded.output_folder_id, ''), colleges.output_folder_id),
       updated_at = excluded.updated_at`
  ).bind(
    tenantId,
    String(payload.collegeName || '').trim(),
    String(payload.universityName || '').trim(),
    spreadsheetId,
    String(payload.logoUrl || '').trim(),
    String(payload.outputFolderId || '').trim(),
    nowStr,
    nowStr
  ).run();

  // ضمان تهيئة القوالب الافتراضية وعدادات التصدير للكلية الجديدة
  const seedStmts = [
    env.DB.prepare(
      'INSERT OR IGNORE INTO export_counters (tenant_id, general, service, postgrad) VALUES (?, 0, 0, 0)'
    ).bind(tenantId)
  ];
  for (const type of ['general', 'service', 'postgrad']) {
    const def = DEFAULT_TEMPLATES[type];
    seedStmts.push(
      env.DB.prepare(
        'INSERT OR IGNORE INTO templates (tenant_id, cert_type, doc_id_male, doc_id_female) VALUES (?, ?, ?, ?)'
      ).bind(tenantId, type, def.docId_male, def.docId_female)
    );
  }
  await env.DB.batch(seedStmts);

  const ip = request.headers.get('CF-Connecting-IP') || '';
  await addLog(env, '', userData.username, 'حفظ كلية', '', '', 'كلية: ' + tenantId, ip);
  return { success: true, spreadsheetId };
}

async function handleGetUsersList(env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData || userData.role !== 'superadmin') return { error: 'غير مصرح' };

  const res = await env.DB.prepare(
    'SELECT username, password, tenant_id, role FROM users ORDER BY rowid ASC'
  ).all();

  const users = (res.results || []).map(r => ({
    username: r.username,
    password: r.password,
    tenantId: r.tenant_id || '',
    role: r.role || 'editor'
  }));

  return { success: true, users };
}

async function handleSaveUser(request, env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData || userData.role !== 'superadmin') return { error: 'غير مصرح' };

  const username = String((payload && payload.username) || '').trim();
  if (!username) return { error: 'يرجى إدخال اسم المستخدم' };

  const ip = request.headers.get('CF-Connecting-IP') || '';

  if (payload && payload.deleteUser) {
    if (username === 'admin') {
      return { error: 'لا يمكن حذف حساب المدير العام الرئيسي (admin)' };
    }
    await env.DB.prepare('DELETE FROM users WHERE username = ?').bind(username).run();
    await addLog(env, '', userData.username, 'حذف مستخدم', '', '', 'مستخدم: ' + username, ip);
    return { success: true };
  }

  const password = String((payload && payload.password) || '').trim();
  const tenantId = String((payload && payload.tenantId) || '').trim().toLowerCase();
  const role = String((payload && payload.role) || 'editor').trim();
  const nowStr = formatBaghdadTimestamp();

  if (!password) return { error: 'يرجى إدخال كلمة المرور' };

  await env.DB.prepare(
    `INSERT INTO users (username, password, tenant_id, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(username) DO UPDATE SET
       password = excluded.password,
       tenant_id = excluded.tenant_id,
       role = excluded.role,
       updated_at = excluded.updated_at`
  ).bind(username, password, tenantId, role, nowStr, nowStr).run();

  await addLog(env, '', userData.username, 'حفظ مستخدم', '', '', 'مستخدم: ' + username, ip);
  return { success: true };
}

async function handleSetupNewTenant(request, env, payload, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData || userData.role !== 'superadmin') return { error: 'غير مصرح' };

  const tenantId = String((payload && payload.tenantId) || '').trim().toLowerCase();
  const collegeName = String((payload && payload.collegeName) || '').trim();
  const universityName = String((payload && payload.universityName) || '').trim();
  const logoUrl = String((payload && payload.logoUrl) || '').trim();
  const outputFolderId = String((payload && payload.outputFolderId) || '').trim();
  const spreadsheetId = String((payload && payload.spreadsheetId) || '').trim() || ('Cloudflare D1 (' + tenantId + ')');

  const username = String((payload && payload.username) || '').trim();
  const password = String((payload && payload.password) || '').trim();
  const userRole = String((payload && payload.userRole) || 'admin').trim();

  if (!tenantId || !collegeName || !universityName || !username || !password) {
    return { error: 'يرجى ملء جميع الحقول المطلوبة (اسم المستخدم، كلمة المرور، كود واسم الكلية، والجامعة)' };
  }

  if (!/^[a-z0-9_]+$/.test(tenantId)) {
    return { error: 'كود الكلية يجب أن يحتوي على أحرف إنجليزية وأرقام وعلامة _ فقط وبدون مسافات' };
  }

  const nowStr = formatBaghdadTimestamp();
  const stmts = [
    env.DB.prepare(
      `INSERT INTO colleges (
         tenant_id, college_name, university_name, spreadsheet_id,
         logo_url, output_folder_id, dean_name, registrar_name, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, '', '', ?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET
         college_name = excluded.college_name,
         university_name = excluded.university_name,
         spreadsheet_id = excluded.spreadsheet_id,
         logo_url = excluded.logo_url,
         output_folder_id = excluded.output_folder_id,
         updated_at = excluded.updated_at`
    ).bind(tenantId, collegeName, universityName, spreadsheetId, logoUrl, outputFolderId, nowStr, nowStr),
    env.DB.prepare(
      `INSERT INTO users (username, password, tenant_id, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(username) DO UPDATE SET
         password = excluded.password,
         tenant_id = excluded.tenant_id,
         role = excluded.role,
         updated_at = excluded.updated_at`
    ).bind(username, password, tenantId, userRole, nowStr, nowStr),
    env.DB.prepare(
      'INSERT OR IGNORE INTO export_counters (tenant_id, general, service, postgrad) VALUES (?, 0, 0, 0)'
    ).bind(tenantId)
  ];

  for (const type of ['general', 'service', 'postgrad']) {
    const def = DEFAULT_TEMPLATES[type];
    const inp = payload.templates && payload.templates[type];
    const docMale = (inp && String(inp.docId_male || '').trim()) || def.docId_male;
    const docFemale = (inp && String(inp.docId_female || '').trim()) || def.docId_female;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO templates (tenant_id, cert_type, doc_id_male, doc_id_female)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(tenant_id, cert_type) DO UPDATE SET
           doc_id_male = excluded.doc_id_male,
           doc_id_female = excluded.doc_id_female`
      ).bind(tenantId, type, docMale, docFemale)
    );
  }

  await env.DB.batch(stmts);

  const ip = request.headers.get('CF-Connecting-IP') || '';
  await addLog(env, '', userData.username, 'تجهيز منظومة متكاملة', '', '', 'الكلية: ' + tenantId + '، الحساب: ' + username, ip);
  return { success: true, tenantId, username, spreadsheetId };
}

/* ============================================================================
 * 7. الإحصائيات العامة ولوحة التحكم (Global Analytics — Real-Time SQL)
 * ============================================================================ */

function parseGpaNumeric(val) {
  if (val === null || val === undefined) return null;
  let str = String(val).trim();
  if (!str) return null;
  str = str.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
           .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
           .replace(/[٫,]/g, '.')
           .replace(/[%٪\s]/g, '');
  const n = parseFloat(str);
  return (!isNaN(n) && n > 0 && n <= 100) ? n : null;
}

async function handleGetGlobalAnalytics(env, token) {
  const userData = await verifySessionToken(env, token);
  if (!userData || (userData.role !== 'superadmin' && userData.role !== 'admin')) {
    return { error: 'غير مصرح — يرجى تسجيل الدخول كمسؤول أو مسؤول عام' };
  }

  const isSuper = userData.role === 'superadmin';

  const collegesQuery = isSuper
    ? env.DB.prepare('SELECT tenant_id, college_name, university_name FROM colleges ORDER BY tenant_id ASC')
    : env.DB.prepare('SELECT tenant_id, college_name, university_name FROM colleges WHERE tenant_id = ?').bind(userData.tenantId);

  const usersCountQuery = isSuper
    ? env.DB.prepare('SELECT COUNT(*) AS cnt FROM users')
    : env.DB.prepare('SELECT COUNT(*) AS cnt FROM users WHERE tenant_id = ?').bind(userData.tenantId);

  const studentsQuery = isSuper
    ? env.DB.prepare('SELECT id, tenant_id, year_label, sheet_name, seq, full_name, department, gender, attempt, gpa, uni_order_num, uni_order_date FROM students')
    : env.DB.prepare('SELECT id, tenant_id, year_label, sheet_name, seq, full_name, department, gender, attempt, gpa, uni_order_num, uni_order_date FROM students WHERE tenant_id = ?').bind(userData.tenantId);

  const countersQuery = isSuper
    ? env.DB.prepare('SELECT tenant_id, general, service, postgrad FROM export_counters')
    : env.DB.prepare('SELECT tenant_id, general, service, postgrad FROM export_counters WHERE tenant_id = ?').bind(userData.tenantId);

  const [collegesRes, usersCountRes, studentsRes, countersRes] = await env.DB.batch([
    collegesQuery,
    usersCountQuery,
    studentsQuery,
    countersQuery
  ]);

  const collegesMap = new Map();
  for (const c of (collegesRes.results || [])) {
    collegesMap.set(c.tenant_id, {
      tenantId: c.tenant_id,
      collegeName: c.college_name || c.tenant_id,
      universityName: c.university_name || '',
      yearsSet: new Set(),
      deptsSet: new Set(),
      studentsCount: 0,
      sumGpa: 0,
      gpaCount: 0,
      maleCount: 0,
      femaleCount: 0
    });
  }

  const totalUsers = Number((usersCountRes.results && usersCountRes.results[0] && usersCountRes.results[0].cnt) || 0);
  const yearsSet = new Set();
  const deptsSet = new Set();
  const groupMap = new Map();
  const cohortMap = new Map(); // tid||year||dept -> { collegeName, tenantId, year, dept, count, sumGpa, gpaCount, list: [] }

  let totalStudents = 0;
  let totalMale = 0;
  let totalFemale = 0;
  let totalFirstAttempt = 0;
  let totalSecondAttempt = 0;
  let sumGpa = 0;
  let gpaCount = 0;

  for (const s of (studentsRes.results || [])) {
    const tid = String(s.tenant_id || '').trim().toLowerCase();
    const clg = collegesMap.get(tid);
    if (!clg) continue;

    const yearLabel = String(s.year_label || '').trim();
    if (yearLabel) {
      yearsSet.add(yearLabel);
      clg.yearsSet.add(yearLabel);
    }

    const dept = String(s.department || '').trim() || 'غير محدد';
    clg.deptsSet.add(dept);
    deptsSet.add(dept);

    totalStudents++;
    clg.studentsCount++;

    let gender = 'غير محدد';
    const gVal = String(s.gender || '').trim();
    if (/^(ذكر|M|ذ|male)$/i.test(gVal)) {
      gender = 'ذكر';
      clg.maleCount++;
      totalMale++;
    } else if (/^(أنثى|انثى|F|أ|female)$/i.test(gVal)) {
      gender = 'أنثى';
      clg.femaleCount++;
      totalFemale++;
    }

    let attempt = 'غير محدد';
    const aVal = String(s.attempt || '').trim();
    if (/^(الأول|الاول|1|اول|اولى)$/i.test(aVal)) {
      attempt = 'الأول';
      totalFirstAttempt++;
    } else if (/^(الثاني|2|ثاني|ثانية)$/i.test(aVal)) {
      attempt = 'الثاني';
      totalSecondAttempt++;
    }

    const gpaVal = parseGpaNumeric(s.gpa);
    if (gpaVal !== null) {
      clg.sumGpa += gpaVal;
      clg.gpaCount++;
      sumGpa += gpaVal;
      gpaCount++;
    }

    // تجميع قائمة الطلبة لكل (كلية + سنة + قسم) لاستخراج الأوائل الثلاثة بدقة
    const cohortKey = tid + '||' + yearLabel + '||' + dept;
    let cohort = cohortMap.get(cohortKey);
    if (!cohort) {
      cohort = {
        collegeName: clg.collegeName,
        tenantId: tid,
        year: yearLabel,
        dept,
        count: 0,
        sumGpa: 0,
        gpaCount: 0,
        list: []
      };
      cohortMap.set(cohortKey, cohort);
    }
    cohort.count++;
    if (gpaVal !== null) {
      cohort.sumGpa += gpaVal;
      cohort.gpaCount++;
      const fullName = String(s.full_name || '').trim();
      if (fullName) {
        cohort.list.push({
          id: s.id,
          fullName,
          sheetName: String(s.sheet_name || '').trim(),
          seq: String(s.seq || '').trim(),
          gpa: Number(gpaVal.toFixed(3)),
          attempt,
          gender,
          uniOrderNum: String(s.uni_order_num || '').trim(),
          uniOrderDate: String(s.uni_order_date || '').trim()
        });
      }
    }

    const key = tid + '||' + yearLabel + '||' + dept + '||' + gender + '||' + attempt;
    let grp = groupMap.get(key);
    if (!grp) {
      grp = {
        collegeName: clg.collegeName,
        tenantId: tid,
        year: yearLabel,
        dept,
        gender,
        attempt,
        count: 0,
        sumGpa: 0,
        gpaCount: 0
      };
      groupMap.set(key, grp);
    }
    grp.count++;
    if (gpaVal !== null) {
      grp.sumGpa += gpaVal;
      grp.gpaCount++;
    }
  }

  // استخراج الأوائل الثلاثة لكل (كلية + سنة + قسم) في نمطي: جميع الأدوار + الدور الأول فقط
  const topGraduates = [];
  const cmpStudent = (a, b) => {
    if (b.gpa !== a.gpa) return b.gpa - a.gpa;
    const aFirst = a.attempt === 'الأول' ? 1 : 0;
    const bFirst = b.attempt === 'الأول' ? 1 : 0;
    if (bFirst !== aFirst) return bFirst - aFirst;
    return a.fullName.localeCompare(b.fullName, 'ar');
  };

  for (const cohort of cohortMap.values()) {
    if (!cohort.list.length) continue;
    const cohortAvgGpa = cohort.gpaCount > 0 ? parseFloat((cohort.sumGpa / cohort.gpaCount).toFixed(2)) : 0;
    const sortedAll = cohort.list.slice().sort(cmpStudent);
    const sortedFirst = sortedAll.filter(x => x.attempt === 'الأول');

    const pickedMap = new Map();
    sortedAll.slice(0, 3).forEach((st, idx) => {
      pickedMap.set(st.id, {
        ...st,
        collegeName: cohort.collegeName,
        tenantId: cohort.tenantId,
        year: cohort.year,
        dept: cohort.dept,
        cohortSize: cohort.count,
        cohortAvgGpa,
        rankAll: idx + 1,
        rankFirst: null
      });
    });

    sortedFirst.slice(0, 3).forEach((st, idx) => {
      if (pickedMap.has(st.id)) {
        pickedMap.get(st.id).rankFirst = idx + 1;
      } else {
        pickedMap.set(st.id, {
          ...st,
          collegeName: cohort.collegeName,
          tenantId: cohort.tenantId,
          year: cohort.year,
          dept: cohort.dept,
          cohortSize: cohort.count,
          cohortAvgGpa,
          rankAll: null,
          rankFirst: idx + 1
        });
      }
    });

    for (const item of pickedMap.values()) {
      topGraduates.push(item);
    }
  }

  topGraduates.sort((a, b) => {
    if (a.year !== b.year) return b.year.localeCompare(a.year);
    if (a.collegeName !== b.collegeName) return a.collegeName.localeCompare(b.collegeName, 'ar');
    if (a.dept !== b.dept) return a.dept.localeCompare(b.dept, 'ar');
    return (a.rankAll || 99) - (b.rankAll || 99);
  });

  const rawAggregated = Array.from(groupMap.values()).map(g => ({
    collegeName: g.collegeName,
    tenantId: g.tenantId,
    year: g.year,
    dept: g.dept,
    gender: g.gender,
    attempt: g.attempt,
    studentCount: g.count,
    avgGpa: g.gpaCount > 0 ? parseFloat((g.sumGpa / g.gpaCount).toFixed(2)) : 0
  })).sort((a, b) => {
    if (a.year !== b.year) return a.year.localeCompare(b.year);
    if (a.collegeName !== b.collegeName) return a.collegeName.localeCompare(b.collegeName);
    return a.dept.localeCompare(b.dept);
  });

  const collegesList = Array.from(collegesMap.values()).map(c => ({
    tenantId: c.tenantId,
    collegeName: c.collegeName,
    universityName: c.universityName,
    yearsCount: c.yearsSet.size,
    studentsCount: c.studentsCount,
    avgGpa: c.gpaCount > 0 ? parseFloat((c.sumGpa / c.gpaCount).toFixed(2)) : 0,
    maleCount: c.maleCount,
    femaleCount: c.femaleCount,
    depts: Array.from(c.deptsSet)
  }));

  const exportCounters = {};
  for (const row of (countersRes.results || [])) {
    const tId = String(row.tenant_id || '').trim().toLowerCase();
    const g = Number(row.general || 0);
    const sv = Number(row.service || 0);
    const p = Number(row.postgrad || 0);
    exportCounters[tId] = { general: g, service: sv, postgrad: p, total: g + sv + p };
  }

  return {
    summary: {
      totalColleges: collegesList.length,
      totalUsers,
      totalStudents,
      totalYears: yearsSet.size,
      totalDepts: deptsSet.size,
      avgGpa: gpaCount > 0 ? parseFloat((sumGpa / gpaCount).toFixed(2)) : 0
    },
    colleges: collegesList,
    genderDistribution: {
      male: totalMale,
      female: totalFemale
    },
    attemptDistribution: {
      first: totalFirstAttempt,
      second: totalSecondAttempt
    },
    rawAggregated,
    topGraduates,
    exportCounters
  };
}

/* ============================================================================
 * 8. دوال التشفير والحماية (Web Crypto API)
 * ============================================================================ */

async function createSessionToken(env, userObj) {
  if (!env.HMAC_SECRET) throw new Error('HMAC_SECRET is not configured');
  const payloadObj = {
    u: userObj.username,
    r: userObj.role,
    t: userObj.tenantId,
    cn: userObj.collegeName || '',
    lu: userObj.logoUrl || '',
    exp: Date.now() + SESSION_TTL_MS,
    jti: crypto.randomUUID()
  };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const sig = await hmacSign(encoded, env.HMAC_SECRET);
  return `${encoded}.${sig}`;
}

async function verifySessionToken(env, token) {
  try {
    if (!env.HMAC_SECRET || !token || typeof token !== 'string' || !token.includes('.')) {
      return null;
    }
    const parts = token.split('.');
    if (parts.length !== 2) return null;

    const [encoded, sig] = parts;
    const expectedSig = await hmacSign(encoded, env.HMAC_SECRET);
    if (!constantTimeEquals(sig, expectedSig)) return null;

    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded)));
    if (!parsed.exp || Date.now() > Number(parsed.exp)) return null;

    if (parsed.jti) {
      const revoked = await env.DB.prepare(
        'SELECT jti FROM revoked_tokens WHERE jti = ?'
      ).bind(parsed.jti).first();
      if (revoked) return null;
    }

    return {
      username: parsed.u,
      role: parsed.r,
      tenantId: String(parsed.t || '').trim().toLowerCase(),
      collegeName: parsed.cn || '',
      logoUrl: parsed.lu || '',
      jti: parsed.jti,
      exp: parsed.exp
    };
  } catch (e) {
    return null;
  }
}

async function hmacSign(data, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return base64UrlEncode(new Uint8Array(sigBuf));
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function base64UrlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function constantTimeEquals(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  const len = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < len; i++) {
    const ca = i < strA.length ? strA.charCodeAt(i) : 0;
    const cb = i < strB.length ? strB.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

/* ============================================================================
 * 9. دوال مساعدة (Utilities, Normalization, Batching, CORS)
 * ============================================================================ */

async function runInBatches(env, statements, chunkSize) {
  for (let i = 0; i < statements.length; i += chunkSize) {
    await env.DB.batch(statements.slice(i, i + chunkSize));
  }
}

function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch (e) {
    return fallback;
  }
}

function normalizeYearLabel(raw) {
  const s = String(raw || '').trim().replace(/^year\s*/i, '');
  const m = s.match(/(\d{4})\s*[-–_]\s*(\d{4})/);
  return m ? (m[1] + '-' + m[2]) : s;
}

function normalizeTextJS(s) {
  return String(s || '')
    .replace(/\s+/g, ' ').trim()
    .replace(/[إأآا]/g, 'ا')
    .replace(/[ىي]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

function cleanDeptName(s) {
  return normalizeTextJS(s).replace(/^[:\-_#\s]+/, '').trim();
}

function detectGender(studentData) {
  const genderValue = (studentData && (studentData['الجنس'] || studentData['جنس'])) || '';
  const genderStr = String(genderValue).trim().toLowerCase();
  if (genderStr === 'أنثى' || genderStr === 'انثى' || genderStr === 'f' || genderStr === 'female') {
    return 'female';
  }
  return 'male';
}

function normalizeStudyType(val) {
  const s = String(val || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (s.includes('مسائ') || s.includes('مساي') || lower === 'evening' || lower === 'e') return 'مسائي';
  if (s.includes('صباح') || lower === 'morning' || lower === 'm') return 'صباحي';
  return s;
}

function normalizeDateValue(val) {
  if (val === null || val === undefined || val === '') return '';
  const s = String(val).trim();
  if (!s) return '';

  // Excel serial number (e.g. 44126)
  const num = Number(s);
  if (!isNaN(num) && /^\d+(\.\d+)?$/.test(s) && num > 20000 && num < 60000) {
    const d = new Date((num - 25569) * 86400000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  // ISO format
  if (s.includes('T')) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or MM/DD/YYYY
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    const p1 = parseInt(m[1], 10);
    const p2 = parseInt(m[2], 10);
    if (p2 > 12 && p1 <= 12) {
      // MM/DD/YYYY (مثل 10/23/2017)
      return `${m[3]}-${String(p1).padStart(2, '0')}-${String(p2).padStart(2, '0')}`;
    }
    // DD/MM/YYYY
    return `${m[3]}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
  }

  return s;
}

function formatBaghdadTimestamp(dateObj) {
  const d = dateObj || new Date();
  // توقيت بغداد UTC+3
  const baghdad = new Date(d.getTime() + 3 * 60 * 60 * 1000);
  const y = baghdad.getUTCFullYear();
  const m = String(baghdad.getUTCMonth() + 1).padStart(2, '0');
  const day = String(baghdad.getUTCDate()).padStart(2, '0');
  const hh = String(baghdad.getUTCHours()).padStart(2, '0');
  const mm = String(baghdad.getUTCMinutes()).padStart(2, '0');
  const ss = String(baghdad.getUTCSeconds()).padStart(2, '0');
  return `${y}/${m}/${day} ${hh}:${mm}:${ss}`;
}

function buildCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  };
  if (allowed.includes('*')) {
    headers['Access-Control-Allow-Origin'] = origin || '*';
  } else if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers || {})
  });
}
