var SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 ngày

function getConfig_() {
  var props = PropertiesService.getScriptProperties();
  return {
    allowedEmail: (props.getProperty('ALLOWED_EMAIL') || '').trim().toLowerCase(),
    googleClientId: (props.getProperty('GOOGLE_CLIENT_ID') || '').trim(),
    sessionSalt: (props.getProperty('SESSION_SALT') || '').trim()
  };
}

function hashToken_(token, salt) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    token + '::' + salt,
    Utilities.Charset.UTF_8
  );
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function handleAuthLogin(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    return { ok: false, error: { code: 'MISSING_TOKEN', message: 'Thiếu ID token.' } };
  }

  var cfg = getConfig_();
  if (!cfg.allowedEmail || !cfg.googleClientId || !cfg.sessionSalt) {
    return { ok: false, error: { code: 'SERVER_MISCONFIGURED', message: 'Server chưa cấu hình Script Properties.' } };
  }

  var resp = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true }
  );

  if (resp.getResponseCode() !== 200) {
    return { ok: false, error: { code: 'INVALID_GOOGLE_TOKEN', message: 'Token Google không hợp lệ.' } };
  }

  var payload = JSON.parse(resp.getContentText());
  var validIss = payload.iss === 'accounts.google.com' || payload.iss === 'https://accounts.google.com';
  var expMs = Number(payload.exp || 0) * 1000;
  var email = String(payload.email || '').trim().toLowerCase();
  var emailVerified = String(payload.email_verified) === 'true';

  if (!validIss || payload.aud !== cfg.googleClientId || expMs <= Date.now() || !emailVerified) {
    return { ok: false, error: { code: 'TOKEN_CHECK_FAILED', message: 'Xác minh tài khoản Google thất bại.' } };
  }

  if (email !== cfg.allowedEmail) {
    return { ok: false, error: { code: 'FORBIDDEN', message: 'Tài khoản này không có quyền truy cập.' } };
  }

  var rawToken = Utilities.getUuid() + '-' + Utilities.getUuid();
  var tokenHash = hashToken_(rawToken, cfg.sessionSalt);
  var expiresAt = Date.now() + SESSION_TTL_MS;

  var props = PropertiesService.getScriptProperties();
  props.setProperty('SESSION_' + tokenHash, JSON.stringify({
    email: email,
    expires_at: expiresAt
  }));

  return {
    ok: true,
    data: {
      session_token: rawToken,
      email: email,
      expires_at: new Date(expiresAt).toISOString()
    }
  };
}

function verifySession(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') {
    return { ok: false, error: { code: 'UNAUTHORIZED', message: 'Chưa đăng nhập.' } };
  }

  var cfg = getConfig_();
  var tokenHash = hashToken_(rawToken, cfg.sessionSalt);
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty('SESSION_' + tokenHash);

  if (!raw) {
    return { ok: false, error: { code: 'SESSION_INVALID', message: 'Phiên đăng nhập không hợp lệ.' } };
  }

  var session = JSON.parse(raw);
  if (Number(session.expires_at) <= Date.now()) {
    props.deleteProperty('SESSION_' + tokenHash);
    return { ok: false, error: { code: 'SESSION_EXPIRED', message: 'Phiên đã hết hạn.' } };
  }

  // Tự gia hạn thêm 90 ngày khi người dùng đang hoạt động
  var newExpiresAt = Date.now() + SESSION_TTL_MS;
  session.expires_at = newExpiresAt;
  props.setProperty('SESSION_' + tokenHash, JSON.stringify(session));

  return {
    ok: true,
    email: session.email,
    expires_at: new Date(newExpiresAt).toISOString()
  };
}

function handleAuthLogout(rawToken) {
  if (rawToken && typeof rawToken === 'string') {
    var cfg = getConfig_();
    var tokenHash = hashToken_(rawToken, cfg.sessionSalt);
    PropertiesService.getScriptProperties().deleteProperty('SESSION_' + tokenHash);
  }
  return { ok: true, data: { logged_out: true } };
}