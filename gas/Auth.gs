// Đăng nhập Google + phiên 90 ngày. Dùng lại Script Properties cũ:
// ALLOWED_EMAIL, GOOGLE_CLIENT_ID, SESSION_SALT, SPREADSHEET_ID
var SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

function getConfig_() {
  var props = PropertiesService.getScriptProperties();
  return {
    allowedEmail: (props.getProperty('ALLOWED_EMAIL') || '').trim().toLowerCase(),
    googleClientId: (props.getProperty('GOOGLE_CLIENT_ID') || '').trim(),
    sessionSalt: (props.getProperty('SESSION_SALT') || '').trim()
  };
}

function hashToken_(token, salt) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token + '::' + salt, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function handleAuthLogin(idToken) {
  if (!idToken || typeof idToken !== 'string') return fail_('MISSING_TOKEN', 'Thiếu ID token.');
  var cfg = getConfig_();
  if (!cfg.allowedEmail || !cfg.googleClientId || !cfg.sessionSalt) {
    return fail_('SERVER_MISCONFIGURED', 'Server chưa cấu hình Script Properties.');
  }
  var resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) return fail_('INVALID_GOOGLE_TOKEN', 'Token Google không hợp lệ.');

  var p = JSON.parse(resp.getContentText());
  var validIss = p.iss === 'accounts.google.com' || p.iss === 'https://accounts.google.com';
  var email = String(p.email || '').trim().toLowerCase();
  if (!validIss || p.aud !== cfg.googleClientId || Number(p.exp || 0) * 1000 <= Date.now() || String(p.email_verified) !== 'true') {
    return fail_('TOKEN_CHECK_FAILED', 'Xác minh tài khoản Google thất bại.');
  }
  if (email !== cfg.allowedEmail) return fail_('FORBIDDEN', 'Tài khoản này không có quyền truy cập.');

  var raw = Utilities.getUuid() + '-' + Utilities.getUuid();
  var expiresAt = Date.now() + SESSION_TTL_MS;
  PropertiesService.getScriptProperties().setProperty('SESSION_' + hashToken_(raw, cfg.sessionSalt),
    JSON.stringify({ email: email, expires_at: expiresAt }));
  return ok_({ session_token: raw, email: email, expires_at: new Date(expiresAt).toISOString() });
}

function verifySession(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return fail_('UNAUTHORIZED', 'Chưa đăng nhập.');
  var cfg = getConfig_();
  var key = 'SESSION_' + hashToken_(rawToken, cfg.sessionSalt);
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty(key);
  if (!raw) return fail_('SESSION_INVALID', 'Phiên đăng nhập không hợp lệ.');
  var session = JSON.parse(raw);
  if (Number(session.expires_at) <= Date.now() || session.email !== cfg.allowedEmail) {
    props.deleteProperty(key);
    return fail_('SESSION_EXPIRED', 'Phiên đã hết hạn.');
  }
  // Chỉ ghi gia hạn tối đa 1 lần/ngày để mỗi yêu cầu nhanh hơn
  if (Number(session.expires_at) - Date.now() < SESSION_TTL_MS - 24 * 60 * 60 * 1000) {
    session.expires_at = Date.now() + SESSION_TTL_MS;
    props.setProperty(key, JSON.stringify(session));
  }
  return { ok: true, email: session.email, expires_at: new Date(session.expires_at).toISOString() };
}

function handleAuthLogout(rawToken) {
  if (rawToken && typeof rawToken === 'string') {
    PropertiesService.getScriptProperties().deleteProperty('SESSION_' + hashToken_(rawToken, getConfig_().sessionSalt));
  }
  return ok_({ logged_out: true });
}
