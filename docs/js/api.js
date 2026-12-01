window.ApiClient = {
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
  call: async function (action, data, requestId) {
    var payload = {
      action: action,
      session_token: this.getToken(),
      request_id: requestId || this.newRequestId(),
      data: data || {}
    };

    var res = await fetch(window.APP_CONFIG.GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error('Lỗi mạng: ' + res.status);
    }
    return await res.json();
  }
};