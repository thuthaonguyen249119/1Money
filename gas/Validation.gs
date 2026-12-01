function sanitizeText_(val, maxLen) {
  if (val === null || val === undefined) return '';
  var s = String(val).trim();
  if (maxLen && s.length > maxLen) {
    s = s.substring(0, maxLen);
  }
  return s;
}

// Chặn chèn công thức vào Google Sheets (=, +, -, @, tab, xuống dòng)
function safeSheetText_(val) {
  var s = String(val === null || val === undefined ? '' : val);
  if (/^[=+\-@\t\r\n]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function validateRequiredName_(val, fieldLabel) {
  var s = sanitizeText_(val, 120);
  if (!s) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: fieldLabel + ' không được để trống.' } };
  }
  return { ok: true, value: s };
}

function validateAmount_(val) {
  if (val === null || val === undefined || val === '') {
    return { ok: true, value: null };
  }
  var num = Number(val);
  if (!isFinite(num) || Math.floor(num) !== num || num < 0) {
    return { ok: false, error: { code: 'INVALID_AMOUNT', message: 'Số tiền phải là số nguyên không âm hoặc để trống.' } };
  }
  return { ok: true, value: num };
}

function validateYearMonth_(val) {
  var s = sanitizeText_(val, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) {
    return { ok: false, error: { code: 'INVALID_MONTH', message: 'Tháng phải có định dạng YYYY-MM (ví dụ 2026-12).' } };
  }
  return { ok: true, value: s };
}