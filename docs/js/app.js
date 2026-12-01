(function () {
  var statusEl = document.getElementById('status-text');
  var loginBox = document.getElementById('login-box');
  var userBox = document.getElementById('user-box');
  var userEmailEl = document.getElementById('user-email');

  function setStatus(msg) {
    statusEl.textContent = msg;
  }

  function showLogin() {
    loginBox.classList.remove('hidden');
    userBox.classList.add('hidden');
  }

  function showUser(email) {
    loginBox.classList.add('hidden');
    userBox.classList.remove('hidden');
    userEmailEl.textContent = email;
  }

  async function checkSession() {
    if (!window.APP_CONFIG || !window.APP_CONFIG.GAS_URL || window.APP_CONFIG.GAS_URL.indexOf('DAN_URL') !== -1) {
      setStatus('Lỗi: Bạn chưa dán URL Apps Script hoặc Client ID vào file docs/js/config.js.');
      return;
    }

    if (!window.ApiClient.getToken()) {
      setStatus('Vui lòng đăng nhập Google để kết nối.');
      showLogin();
      return;
    }

    try {
      var res = await window.ApiClient.call('auth_me', {});
      if (res.ok) {
        setStatus('Kết nối Apps Script thành công.');
        showUser(res.data.email);
      } else {
        window.ApiClient.setToken('');
        setStatus(res.error && res.error.message ? res.error.message : 'Phiên hết hạn.');
        showLogin();
      }
    } catch (err) {
      setStatus('Không gọi được server: ' + err.message);
    }
  }

  async function handleCredentialResponse(response) {
    setStatus('Đang xác minh tài khoản...');
    try {
      var res = await window.ApiClient.call('auth_login', { id_token: response.credential });
      if (res.ok) {
        window.ApiClient.setToken(res.data.session_token);
        setStatus('Đăng nhập & kết nối thành công!');
        showUser(res.data.email);
      } else {
        setStatus('Từ chối đăng nhập: ' + (res.error ? res.error.message : 'Lỗi không rõ'));
      }
    } catch (err) {
      setStatus('Lỗi kết nối: ' + err.message);
    }
  }

  function initGoogleButton(retries) {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      try {
        window.google.accounts.id.initialize({
          client_id: window.APP_CONFIG.GOOGLE_CLIENT_ID,
          callback: handleCredentialResponse
        });
        window.google.accounts.id.renderButton(
          document.getElementById('google-btn'),
          { theme: 'outline', size: 'large', width: 280 }
        );
      } catch (err) {
        setStatus('Lỗi khởi tạo nút Google: ' + err.message);
      }
      return;
    }
    if (retries > 0) {
      setTimeout(function () { initGoogleButton(retries - 1); }, 300);
    } else {
      setStatus('Không tải được nút Đăng nhập Google (kiểm tra mạng hoặc trình chặn quảng cáo).');
    }
  }

  document.getElementById('btn-ping').addEventListener('click', async function () {
    setStatus('Đang kiểm tra server...');
    try {
      var res = await window.ApiClient.call('auth_me', {});
      if (res.ok) {
        setStatus('Server phản hồi OK lúc ' + res.data.server_time);
      } else {
        setStatus('Lỗi: ' + res.error.message);
      }
    } catch (err) {
      setStatus('Lỗi gọi server: ' + err.message);
    }
  });

  document.getElementById('btn-logout').addEventListener('click', async function () {
    try {
      await window.ApiClient.call('auth_logout', {});
    } catch (e) {}
    window.ApiClient.setToken('');
    setStatus('Đã đăng xuất.');
    showLogin();
  });

  window.addEventListener('load', function () {
    checkSession();
    initGoogleButton(20);
  });
})();