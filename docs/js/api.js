window.ApiClient = {
  NETWORK_ERROR: 'NETWORK_ERROR',
  TOKEN_KEY: '1money_session_token',
  getToken: function () { return localStorage.getItem(this.TOKEN_KEY) || ''; },
  setToken: function (t) { if (t) localStorage.setItem(this.TOKEN_KEY, t); else localStorage.removeItem(this.TOKEN_KEY); },
  newRequestId: function () {
    return window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  },
  // Không throw: lỗi mạng trả { ok:false }. Gửi lại cùng requestId thì server không ghi 2 lần.
  call: async function (action, data, requestId) {
    try {
      var res = await fetch(window.APP_CONFIG.GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: action, session_token: this.getToken(), request_id: requestId || this.newRequestId(), data: data || {} })
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var json = await res.json();
      if (!json.ok && !json.error) json.error = { code: 'UNKNOWN', message: 'Lỗi không rõ từ server.' };
      return json;
    } catch (err) {
      return { ok: false, error: { code: this.NETWORK_ERROR, message: 'Không kết nối được server. Kiểm tra mạng rồi thử lại.' } };
    }
  }
};
