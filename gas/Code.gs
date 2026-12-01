function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: { code: 'BAD_REQUEST', message: 'Thiếu dữ liệu gửi lên.' } });
    }

    var body = JSON.parse(e.postData.contents);
    var action = body.action || '';
    var data = body.data || {};
    var requestId = body.request_id || '';

    if (action === 'auth_login') {
      return jsonResponse(handleAuthLogin(data.id_token));
    }

    var session = verifySession(body.session_token);
    if (!session.ok) {
      return jsonResponse(session);
    }

    if (action === 'auth_me') {
      return jsonResponse({
        ok: true,
        data: { email: session.email, expires_at: session.expires_at, server_time: new Date().toISOString() }
      });
    }

    if (action === 'auth_logout') {
      return jsonResponse(handleAuthLogout(body.session_token));
    }

    // Các thao tác dữ liệu cần khóa LockService để tránh ghi đè đồng thời
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) {
      return jsonResponse({ ok: false, error: { code: 'BUSY', message: 'Hệ thống đang bận, vui lòng thử lại.' } });
    }

    try {
      var isMutation = action.indexOf('_list') === -1 && action.indexOf('_get') === -1;
      if (isMutation && requestId) {
        var cache = CacheService.getScriptCache();
        var cached = cache.get('REQ_' + requestId);
        if (cached) {
          return jsonResponse(JSON.parse(cached));
        }
      }

      var result = action.indexOf('card_') === 0
        ? handlePartBAction(action, data, requestId)
        : action.indexOf('inv_') === 0
          ? handleInvestmentAction(action, data, requestId)
          : action.indexOf('summary_') === 0
            ? handleSummaryAction(action, data)
            : handlePartAAction(action, data, requestId);

        
      if (isMutation && requestId && result.ok) {
        CacheService.getScriptCache().put('REQ_' + requestId, JSON.stringify(result), 600);
      }

      return jsonResponse(result);
    } finally {
      lock.releaseLock();
    }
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