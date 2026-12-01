window.ApiClient = {
  NETWORK_ERROR: 'NETWORK_ERROR',
  getToken: function () {
    return localStorage.getItem('1money_session_token') || '';
  },
  setToken: function (token) {
    if (token) {
      localStorage.setItem('1money_session_token', token);
    } else {
      localStorage.removeItem('1money_session_token');
    }
  },
  newRequestId: function () {
    if (window.crypto && window.crypto.randomUUID) {
      return window.crypto.randomUUID();
    }
    return 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  },
  // Không bao giờ throw: lỗi mạng / phản hồi hỏng đều trả về { ok: false, error: { code: 'NETWORK_ERROR' } }
  // để mọi nơi gọi chỉ cần kiểm tra res.ok.
  // Truyền cùng requestId khi thử lại để server bỏ qua yêu cầu trùng (chống ghi 2 lần).
  call: async function (action, data, requestId) {
    var payload = {
      action: action,
      session_token: this.getToken(),
      request_id: requestId || this.newRequestId(),
      data: data || {}
    };

    try {
      var res = await fetch(window.APP_CONFIG.GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        return { ok: false, error: { code: this.NETWORK_ERROR, message: 'Lỗi mạng: ' + res.status } };
      }
      var json = await res.json();
      if (!json || typeof json !== 'object') {
        return { ok: false, error: { code: this.NETWORK_ERROR, message: 'Phản hồi từ server không hợp lệ.' } };
      }
      if (!json.ok && !json.error) {
        json.error = { code: 'UNKNOWN', message: 'Lỗi không rõ từ server.' };
      }
      return json;
    } catch (err) {
      return { ok: false, error: { code: this.NETWORK_ERROR, message: 'Không kết nối được server. Kiểm tra mạng rồi thử lại.' } };
    }
  }
};
