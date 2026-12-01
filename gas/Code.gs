function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: { code: 'BAD_REQUEST', message: 'Thiếu dữ liệu gửi lên.' } });
    }

    var body = JSON.parse(e.postData.contents);
    var action = body.action || '';
    var data = body.data || {};

    if (action === 'auth_login') {
      return jsonResponse(handleAuthLogin(data.id_token));
    }

    // Mọi action khác bắt buộc phải có phiên hợp lệ
    var session = verifySession(body.session_token);
    if (!session.ok) {
      return jsonResponse(session);
    }

    if (action === 'auth_me') {
      return jsonResponse({
        ok: true,
        data: {
          email: session.email,
          expires_at: session.expires_at,
          server_time: new Date().toISOString()
        }
      });
    }

    if (action === 'auth_logout') {
      return jsonResponse(handleAuthLogout(body.session_token));
    }

    return jsonResponse({ ok: false, error: { code: 'UNKNOWN_ACTION', message: 'Action không hợp lệ.' } });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: { code: 'SERVER_ERROR', message: 'Lỗi xử lý trên server.' }
    });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}